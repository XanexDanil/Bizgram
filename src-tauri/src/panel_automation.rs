use headless_chrome::{Browser, LaunchOptions, Tab};
use serde::Serialize;
use std::ffi::OsStr;
use std::sync::Arc;
use std::time::Duration;

#[derive(Debug, Clone, Serialize)]
pub struct LinkVisitStatus {
    pub found: bool,
    pub phone: String,
    pub link: String,
    pub visited_at: Option<String>,
    pub clicked_at: Option<String>,
    pub has_visited: bool,
    pub has_clicked: bool,
}

fn normalize_panel_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "https://egisz.pro/panel/login".to_string();
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    }
}

fn extract_origin(raw: &str) -> Option<String> {
    let norm = normalize_panel_url(raw);
    let parsed = reqwest::Url::parse(&norm).ok()?;
    let host = parsed.host_str()?;
    let port = parsed.port().map(|p| format!(":{p}")).unwrap_or_default();
    Some(format!("{}://{}{}", parsed.scheme(), host, port))
}

fn open_panel_tab(
    target_url: &str,
    login_val: &str,
    password_val: &str,
) -> Result<(Browser, Arc<Tab>), String> {
    let options = LaunchOptions::default_builder()
        .headless(true)
        .sandbox(false)
        .idle_browser_timeout(Duration::from_secs(45))
        .args(vec![
            OsStr::new("--disable-gpu"),
            OsStr::new("--no-sandbox"),
        ])
        .build()
        .map_err(|e| format!("Ошибка параметров Chrome: {e}"))?;

    let browser =
        Browser::new(options).map_err(|e| format!("Не удалось запустить headless Chrome: {e}"))?;
    let tab = browser
        .new_tab()
        .map_err(|e| format!("Не удалось открыть вкладку: {e}"))?;

    tab.set_default_timeout(Duration::from_secs(20));
    tab.navigate_to(target_url)
        .map_err(|e| format!("Ошибка перехода на {target_url}: {e}"))?;
    tab.wait_until_navigated()
        .map_err(|e| format!("Таймаут загрузки страницы входа: {e}"))?;
    std::thread::sleep(Duration::from_millis(500));

    // Надёжная авторизация через DOM (native value setter + events + form.submit / button click)
    if let Ok(_) = tab.find_element("input[type='password']") {
        let login_json = serde_json::to_string(login_val.trim()).unwrap_or_else(|_| "\"\"".into());
        let pass_json = serde_json::to_string(password_val.trim()).unwrap_or_else(|_| "\"\"".into());

        let login_js = format!(
            r#"
            (() => {{
                const passEl = document.querySelector("input[type='password']");
                if (!passEl) return "no_password_field";

                const form = passEl.closest("form") || document;
                const loginSelectors = [
                    "input[name='login']",
                    "input[name='username']",
                    "input[name='user']",
                    "input[name='email']",
                    "input[placeholder*='Логин' i]",
                    "input[placeholder*='Пользователь' i]",
                    "input[type='text']",
                    "input[type='email']",
                    "input:not([type='password']):not([type='hidden']):not([type='submit']):not([type='button']):not([type='checkbox'])"
                ];

                let loginEl = null;
                for (const sel of loginSelectors) {{
                    const candidate = form.querySelector(sel) || document.querySelector(sel);
                    if (candidate && candidate !== passEl) {{
                        loginEl = candidate;
                        break;
                    }}
                }}
                if (!loginEl) return "no_login_field";

                const setNativeValue = (el, value) => {{
                    el.focus();
                    const proto = Object.getPrototypeOf(el);
                    const desc = Object.getOwnPropertyDescriptor(proto, 'value')
                        || Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
                    if (desc && desc.set) {{
                        desc.set.call(el, value);
                    }} else {{
                        el.value = value;
                    }}
                    el.dispatchEvent(new Event('input', {{ bubbles: true }}));
                    el.dispatchEvent(new Event('change', {{ bubbles: true }}));
                }};

                setNativeValue(loginEl, {login_json});
                setNativeValue(passEl, {pass_json});

                const btn = form.querySelector("button[type='submit'], input[type='submit'], button")
                    || document.querySelector("button[type='submit'], input[type='submit'], button");
                if (btn) {{
                    btn.click();
                    return "clicked";
                }}
                if (form && typeof form.submit === 'function') {{
                    form.submit();
                    return "submitted";
                }}
                return "no_submit";
            }})()
            "#
        );

        let login_action = tab
            .evaluate(&login_js, false)
            .map_err(|e| format!("Ошибка JS-авторизации: {e}"))?
            .value
            .and_then(|v| v.as_str().map(|s| s.to_string()))
            .unwrap_or_default();

        if login_action == "no_login_field" || login_action == "no_submit" {
            return Err(format!("Не удалось заполнить форму входа ({login_action})"));
        }

        // Ждём редирект / исчезновение поля пароля (до ~8 сек)
        let mut logged_in = false;
        for _ in 0..16 {
            std::thread::sleep(Duration::from_millis(500));
            let check_res = tab
                .evaluate(
                    r#"
                    (() => {
                        const hasPass = Boolean(document.querySelector("input[type='password']"));
                        const txt = (document.body.innerText || '').toLowerCase();
                        const hasErr = txt.includes('неверный логин') || txt.includes('неверный пароль') || txt.includes('invalid');
                        if (!hasPass) return 'ok';
                        if (hasErr) return 'auth_err';
                        return 'waiting';
                    })()
                    "#,
                    false,
                )
                .ok()
                .and_then(|r| r.value.and_then(|v| v.as_str().map(|s| s.to_string())))
                .unwrap_or_default();

            if check_res == "ok" {
                logged_in = true;
                break;
            }
            if check_res == "auth_err" {
                return Err(format!(
                    "Панель отклонила логин/пароль (проверьте учётные данные профиля: login='{}').",
                    login_val.trim()
                ));
            }
        }

        if !logged_in {
            let diag = tab
                .evaluate(
                    "JSON.stringify({ url: window.location.href, text: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 220) })",
                    false,
                )
                .ok()
                .and_then(|r| r.value.and_then(|v| v.as_str().map(|s| s.to_string())))
                .unwrap_or_default();
            return Err(format!(
                "Авторизация в панели не завершилась. Страница: {diag}"
            ));
        }
    }

    Ok((browser, tab))
}

fn run_panel_automation_blocking(
    panel_url: String,
    login_val: String,
    password_val: String,
    phone_number: String,
) -> Result<String, String> {
    let target_url = normalize_panel_url(&panel_url);
    let (_browser, tab) = open_panel_tab(&target_url, &login_val, &password_val)?;

    // 2. Надёжный ввод номера телефона именно в поле «Создать ссылку» (не в «Поиск по номеру»)
    let phone_json = serde_json::to_string(phone_number.trim()).unwrap_or_else(|_| "\"\"".into());
    let fill_phone_js = format!(
        r#"
        (() => {{
            const inputs = Array.from(document.querySelectorAll('input')).filter(el => {{
                const t = (el.type || 'text').toLowerCase();
                return !['hidden', 'password', 'submit', 'button', 'checkbox', 'radio'].includes(t);
            }});

            const scoreInput = (el) => {{
                const ph = (el.placeholder || '').toLowerCase();
                const name = (el.name || '').toLowerCase();
                const id = (el.id || '').toLowerCase();
                const container = el.closest('section, form, div')?.innerText?.toLowerCase() || '';
                let s = 0;
                if (ph.includes('напр') || ph.includes('+7999')) s += 50;
                if (name.includes('phone') || id.includes('phone')) s += 20;
                if (ph.includes('телефон') || ph.includes('номер')) s += 15;
                if (container.includes('создать ссылку')) s += 40;
                if (container.includes('поиск по номеру') || ph.includes('введите номер телефона')) s -= 60;
                return s;
            }};

            inputs.sort((a, b) => scoreInput(b) - scoreInput(a));
            const target = inputs[0];
            if (!target) return false;

            target.focus();
            const proto = Object.getPrototypeOf(target);
            const desc = Object.getOwnPropertyDescriptor(proto, 'value')
                || Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
            if (desc && desc.set) {{
                desc.set.call(target, {phone_json});
            }} else {{
                target.value = {phone_json};
            }}
            target.dispatchEvent(new Event('input', {{ bubbles: true }}));
            target.dispatchEvent(new Event('change', {{ bubbles: true }}));
            return true;
        }})()
        "#
    );

    let phone_entered = tab
        .evaluate(&fill_phone_js, false)
        .map_err(|e| format!("Ошибка ввода телефона: {e}"))?
        .value
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    if !phone_entered {
        return Err("Не найдено поле ввода телефона в блоке «Создать ссылку»".to_string());
    }

    // Запоминаем существующие ссылки в DOM до нажатия «Создать ссылку»
    let snapshot_script = r#"
        (() => {
            window.__tgPrevUrls = new Set();
            const addUrl = (u) => { if (u && u.startsWith('http')) window.__tgPrevUrls.add(u.trim()); };
            document.querySelectorAll('a[href]').forEach(a => addUrl(a.href));
            document.querySelectorAll('input, textarea').forEach(el => addUrl(el.value));
            const matches = (document.body.innerText || '').match(/https?:\/\/[^\s<>"']+/g) || [];
            matches.forEach(addUrl);
            return true;
        })()
    "#;
    let _ = tab.evaluate(snapshot_script, false);

    // 3. Нажатие именно кнопки «Создать ссылку» (без опасного fallback на btns[0])
    let click_script = r#"
        (() => {
            const btns = Array.from(document.querySelectorAll('button, input[type="submit"], a.btn'));
            const target = btns.find(b => {
                const txt = (b.innerText || b.value || '').trim().toLowerCase();
                return txt.includes('создать ссылку');
            }) || btns.find(b => {
                const txt = (b.innerText || b.value || '').trim().toLowerCase();
                return txt.includes('создать') || txt.includes('сгенерировать');
            });
            if (!target) return false;
            target.click();
            return true;
        })()
    "#;
    let clicked = tab
        .evaluate(click_script, false)
        .map_err(|e| format!("Ошибка нажатия кнопки создания ссылки: {e}"))?
        .value
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    if !clicked {
        return Err("Кнопка «Создать ссылку» не найдена в DOM".to_string());
    }

    // 4. Ожидание и считывание сгенерированного URL из DOM (до ~8.5 секунд)
    let extract_script = r#"
        (() => {
            const prev = window.__tgPrevUrls || new Set();
            const isUsefulUrl = (u) => {
                if (!u) return false;
                const s = u.trim();
                if (!/^https?:\/\//i.test(s)) return false;
                if (s === window.location.href) return false;
                if (/\/panel\/login\/?$/i.test(s) || /\/logout\/?$/i.test(s)) return false;
                return true;
            };

            const copyInput = document.querySelector('input[readonly], input[data-generated-link], #generatedLink, input[name="link"], input[placeholder*="Ссылка"], input[placeholder*="ссылка"]');
            if (copyInput && isUsefulUrl(copyInput.value)) {
                return copyInput.value.trim();
            }

            const anyNewInput = Array.from(document.querySelectorAll('input, textarea')).find(el => {
                const v = (el.value || '').trim();
                return isUsefulUrl(v) && !prev.has(v);
            });
            if (anyNewInput) return anyNewInput.value.trim();

            const anyUrlInput = Array.from(document.querySelectorAll('input, textarea')).find(el => isUsefulUrl(el.value));
            if (anyUrlInput) return anyUrlInput.value.trim();

            const codeEl = document.querySelector('[data-link], .generated-link');
            if (codeEl && isUsefulUrl(codeEl.textContent)) {
                return codeEl.textContent.trim();
            }

            const anchors = Array.from(document.querySelectorAll('a[href]')).map(a => (a.href || '').trim()).filter(isUsefulUrl);
            const newAnchor = anchors.find(u => !prev.has(u));
            if (newAnchor) return newAnchor;

            const textMatches = (document.body.innerText || '').match(/https?:\/\/[^\s<>"']+/g) || [];
            const newTextUrl = textMatches.map(u => u.trim()).find(u => isUsefulUrl(u) && !prev.has(u));
            if (newTextUrl) return newTextUrl;

            const specialAnchor = Array.from(document.querySelectorAll('table a[href], a[href*="/l/"], a[href*="?code="], a[href*="phone="]'))
                .map(a => (a.href || '').trim())
                .find(isUsefulUrl);
            if (specialAnchor) return specialAnchor;

            return '';
        })()
    "#;

    let mut extracted = String::new();
    for _ in 0..24 {
        std::thread::sleep(Duration::from_millis(350));
        extracted = tab
            .evaluate(extract_script, false)
            .map_err(|e| format!("Ошибка чтения ссылки из DOM: {e}"))?
            .value
            .and_then(|v| v.as_str().map(|s| s.trim().to_string()))
            .unwrap_or_default();
        if !extracted.is_empty() {
            break;
        }
    }

    if extracted.is_empty() {
        let diag = tab
            .evaluate(
                "JSON.stringify({ url: window.location.href, text: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 220) })",
                false,
            )
            .ok()
            .and_then(|r| r.value.and_then(|v| v.as_str().map(|s| s.to_string())))
            .unwrap_or_default();
        return Err(format!(
            "Ссылка не найдена в DOM после нажатия «Создать ссылку». Страница: {diag}"
        ));
    }

    Ok(extracted)
}

fn check_panel_link_status_blocking(
    panel_url: String,
    login_val: String,
    password_val: String,
    target_link: String,
    target_phone: String,
) -> Result<LinkVisitStatus, String> {
    let target_url = normalize_panel_url(&panel_url);
    let (_browser, tab) = open_panel_tab(&target_url, &login_val, &password_val)?;
    std::thread::sleep(Duration::from_millis(600));

    let target_link_json = serde_json::to_string(&target_link).unwrap_or_else(|_| "\"\"".into());
    let target_phone_json = serde_json::to_string(&target_phone).unwrap_or_else(|_| "\"\"".into());

    let check_script = format!(
        r#"
        (() => {{
            const targetLink = {target_link_json}.trim();
            const targetPhone = {target_phone_json}.replace(/\D/g, '').slice(-10);
            const linkTail = targetLink.split('/').filter(Boolean).pop() || '';
            const isFilled = (val) => {{
                const t = (val || '').trim();
                if (!t) return false;
                const low = t.toLowerCase();
                return low !== '-' && low !== '—' && low !== 'нет' && low !== 'null' && low !== 'n/a';
            }};

            const tables = Array.from(document.querySelectorAll('table'));
            for (const tbl of tables) {{
                const headers = Array.from(tbl.querySelectorAll('thead th, tr:first-child th')).map(th => (th.innerText || '').trim().toLowerCase());
                let idxPhone = headers.findIndex(h => h.includes('телефон') || h.includes('номер'));
                let idxVisit = headers.findIndex(h => h.includes('переход') || h.includes('зашел') || h.includes('зашёл'));
                let idxClick = headers.findIndex(h => h.includes('нажал') || h.includes('кнопк') || h.includes('клик'));
                let idxLink = headers.findIndex(h => h.includes('ссылк'));
                if (idxPhone < 0) idxPhone = 0;
                if (idxVisit < 0) idxVisit = 1;
                if (idxClick < 0) idxClick = 2;
                if (idxLink < 0) idxLink = 3;

                const rows = Array.from(tbl.querySelectorAll('tbody tr, tr')).filter(r => r.querySelectorAll('td').length >= 3);
                for (const row of rows) {{
                    const cells = Array.from(row.querySelectorAll('td'));
                    const rowText = (row.innerText || '').trim();
                    const rowDigits = rowText.replace(/\D/g, '');
                    const rowAnchors = Array.from(row.querySelectorAll('a[href]')).map(a => a.href.trim());

                    const linkMatches = targetLink && (
                        rowAnchors.some(h => h === targetLink || (linkTail && h.endsWith('/' + linkTail))) ||
                        rowText.includes(targetLink) ||
                        (linkTail && rowText.includes(linkTail))
                    );
                    const phoneMatches = targetPhone.length >= 10 && rowDigits.includes(targetPhone);

                    if (linkMatches || phoneMatches) {{
                        const phoneVal = (cells[idxPhone]?.innerText || '').trim();
                        const visitVal = (cells[idxVisit]?.innerText || '').trim();
                        const clickVal = (cells[idxClick]?.innerText || '').trim();
                        const linkVal = (cells[idxLink]?.querySelector('a')?.href || cells[idxLink]?.innerText || targetLink).trim();
                        return JSON.stringify({{
                            found: true,
                            phone: phoneVal || targetPhone,
                            link: linkVal || targetLink,
                            visited_at: isFilled(visitVal) ? visitVal : null,
                            clicked_at: isFilled(clickVal) ? clickVal : null,
                            has_visited: isFilled(visitVal),
                            has_clicked: isFilled(clickVal),
                        }});
                    }}
                }}
            }}

            return JSON.stringify({{
                found: false,
                phone: targetPhone,
                link: targetLink,
                visited_at: null,
                clicked_at: null,
                has_visited: false,
                has_clicked: false,
            }});
        }})()
        "#
    );

    let raw_json = tab
        .evaluate(&check_script, false)
        .map_err(|e| format!("Ошибка чтения таблицы переходов: {e}"))?
        .value
        .and_then(|v| v.as_str().map(|s| s.to_string()))
        .unwrap_or_default();

    let parsed: serde_json::Value = serde_json::from_str(&raw_json)
        .map_err(|e| format!("Ошибка разбора статуса перехода: {e}"))?;

    Ok(LinkVisitStatus {
        found: parsed["found"].as_bool().unwrap_or(false),
        phone: parsed["phone"].as_str().unwrap_or("").to_string(),
        link: parsed["link"].as_str().unwrap_or(&target_link).to_string(),
        visited_at: parsed["visited_at"].as_str().map(|s| s.to_string()),
        clicked_at: parsed["clicked_at"].as_str().map(|s| s.to_string()),
        has_visited: parsed["has_visited"].as_bool().unwrap_or(false),
        has_clicked: parsed["has_clicked"].as_bool().unwrap_or(false),
    })
}

async fn try_ux_stand_api_create(panel_url: &str, phone_number: &str) -> Option<Result<String, String>> {
    let origin = extract_origin(panel_url)?;
    let endpoint = format!("{origin}/api/links");
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(75))
        .build()
        .ok()?;
    let resp = client
        .post(&endpoint)
        .json(&serde_json::json!({
            "fio": "",
            "phone": phone_number.trim()
        }))
        .send()
        .await
        .ok()?;

    if resp.status() == reqwest::StatusCode::NOT_FOUND || resp.status() == reqwest::StatusCode::METHOD_NOT_ALLOWED {
        return None;
    }

    let ct = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    if !ct.contains("application/json") {
        return None;
    }

    let status = resp.status();
    let val: serde_json::Value = resp.json().await.ok()?;
    if !status.is_success() {
        let msg = val["error"].as_str().unwrap_or("Ошибка API стенда");
        return Some(Err(msg.to_string()));
    }
    let code = val["code"].as_str()?.trim();
    if code.is_empty() {
        return None;
    }
    Some(Ok(format!("{origin}/l/{code}")))
}

async fn try_ux_stand_api_check(
    panel_url: &str,
    target_link: &str,
    target_phone: &str,
) -> Option<LinkVisitStatus> {
    let origin = extract_origin(panel_url)?;
    let endpoint = format!("{origin}/api/links");
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .ok()?;
    let resp = client.get(&endpoint).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let rows: Vec<serde_json::Value> = resp.json().await.ok()?;
    let link_tail = target_link.trim().trim_end_matches('/').rsplit('/').next().unwrap_or("");
    let phone_digits: String = target_phone.chars().filter(|c| c.is_ascii_digit()).collect();
    let tail_digits = if phone_digits.len() > 10 {
        &phone_digits[phone_digits.len() - 10..]
    } else {
        phone_digits.as_str()
    };

    for row in rows {
        let code = row["code"].as_str().unwrap_or("");
        let row_phone = row["phone"].as_str().unwrap_or("");
        let row_digits: String = row_phone.chars().filter(|c| c.is_ascii_digit()).collect();
        let code_match = !link_tail.is_empty() && code == link_tail;
        let phone_match = tail_digits.len() >= 10 && row_digits.ends_with(tail_digits);
        if code_match || phone_match {
            let visited_at = row["visited_at"]
                .as_str()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let clicked_at = row["clicked_at"]
                .as_str()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            return Some(LinkVisitStatus {
                found: true,
                phone: if row_phone.is_empty() { target_phone.to_string() } else { row_phone.to_string() },
                link: if !code.is_empty() { format!("{origin}/l/{code}") } else { target_link.to_string() },
                has_visited: visited_at.is_some(),
                has_clicked: clicked_at.is_some(),
                visited_at,
                clicked_at,
            });
        }
    }

    Some(LinkVisitStatus {
        found: false,
        phone: target_phone.to_string(),
        link: target_link.to_string(),
        visited_at: None,
        clicked_at: None,
        has_visited: false,
        has_clicked: false,
    })
}

#[tauri::command]
pub async fn automate_panel_create_link(
    panel_url: String,
    login_val: String,
    password_val: String,
    phone_number: String,
) -> Result<String, String> {
    if let Some(api_res) = try_ux_stand_api_create(&panel_url, &phone_number).await {
        return api_res;
    }
    tokio::task::spawn_blocking(move || {
        run_panel_automation_blocking(panel_url, login_val, password_val, phone_number)
    })
    .await
    .map_err(|e| format!("Ошибка фоновой задачи headless Chrome: {e}"))?
}

#[tauri::command]
pub async fn check_panel_link_status(
    panel_url: String,
    login_val: String,
    password_val: String,
    target_link: String,
    target_phone: String,
) -> Result<LinkVisitStatus, String> {
    if let Some(status) = try_ux_stand_api_check(&panel_url, &target_link, &target_phone).await {
        return Ok(status);
    }
    tokio::task::spawn_blocking(move || {
        check_panel_link_status_blocking(panel_url, login_val, password_val, target_link, target_phone)
    })
    .await
    .map_err(|e| format!("Ошибка фоновой проверки перехода: {e}"))?
}
