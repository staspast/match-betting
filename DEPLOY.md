# GitHub Pages — швидкий деплой

Проєкт уже готовий: `index.html` + git-коміт у `main`.

## 1. Увійти в GitHub (один раз)

У PowerShell:

```powershell
gh auth login
```

Обери: **GitHub.com** → **HTTPS** → **Login with a web browser** → скопіюй код з термінала в браузер.

## 2. Створити репозиторій і залити

```powershell
cd C:\Users\marlb\Projects\fifa-2026-predictor
gh repo create fifa-2026-predictor --public --source=. --remote=origin --push
```

## 3. Увімкнути GitHub Pages

```powershell
gh api repos/{owner}/fifa-2026-predictor/pages -X POST -f build_type=legacy -f "source[branch]=main" -f "source[path]=/"
```

Або в браузері: **Settings → Pages → Branch: main → Folder: / (root) → Save**.

## 4. Посилання для друзів

Через 1–2 хвилини:

`https://ТВІЙ-ЛОГІН.github.io/fifa-2026-predictor/`

## Оновлення після змін

Скопіюй новий HTML з робочого столу:

```powershell
Copy-Item $env:USERPROFILE\Desktop\fifa-2026-predictor.html .\index.html -Force
git add index.html
git commit -m "Update predictor"
git push
```
