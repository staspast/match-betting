# Google Sheets sync — налаштування

## 1. Таблиця

1. Створи [Google Sheet](https://sheets.new) (наприклад «FIFA26 Pool»).
2. **Extensions → Apps Script** — встав вміст `Code.gs` з цієї папки.
3. У редакторі: **Run → initSheets** (перший раз дозволи доступ).
4. **Project settings → Script properties** → додай:
   - `SECRET` = довгий випадковий рядок (наприклад `fifa26-xK9mP2...`)

## 2. Deploy Web App

1. **Deploy → New deployment → Web app**
2. Execute as: **Me**
3. Who has access: **Anyone**
4. Скопіюй **Web app URL** (закінчується на `/exec`).

## 3. Сайт (experimental)

У `sync-config.js`:

```javascript
window.SYNC_CONFIG = {
  enabled: true,
  url: 'https://script.google.com/macros/s/XXXX/exec',
  secret: 'той самий SECRET що в Script properties'
};
```

Пуш лише на гілку **`experimental`**. `main` не чіпати, поки не перевірите.

## 4. Модерація гравців

1. Друг закриває тур → рядок у **players** (`status=pending`) і **submissions**.
2. Ти відкриваєш Sheet → вкладка **players** → виділяєш рядок.
3. Меню **FIFA26 → Approve selected player row(s)**.
4. Після approve усі його `pending` submissions стають `accepted` — з’являються на сайті.

**Reject** — меню **FIFA26 → Reject selected player row(s)**.

## 5. Вкладки

| Sheet | Призначення |
|-------|-------------|
| `players` | імʼя, pin_hash, status (pending/approved/rejected) |
| `submissions` | кожен seal = новий рядок (купон + тур) |
| `log` | POST, APPROVE, PIN_FAIL, … |

## 6. Перевірка

Відкрий у браузері (підстав свій URL і secret):

```
https://script.google.com/macros/s/XXXX/exec?action=ping&secret=YOUR_SECRET
```

Має бути: `{"ok":true,"ts":"..."}`
