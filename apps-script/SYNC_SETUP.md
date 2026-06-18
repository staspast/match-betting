# Google Sheets sync — налаштування



## 1. Таблиця



1. Створи [Google Sheet](https://sheets.new) (наприклад «FIFA26 Pool»).

2. **Extensions → Apps Script** — встав вміст `Code.gs` з цієї папки.

3. У редакторі: **Run → initSheets** (перший раз дозволи доступ).

4. *(Опційно)* **Project settings → Script properties** → `SECRET` — лише для admin ping, **не потрібен у браузері**.



## 2. Deploy Web App



1. **Deploy → New deployment → Web app**

2. Execute as: **Me**

3. Who has access: **Anyone**

4. Скопіюй **Web app URL** (закінчується на `/exec`).

5. Після змін у `Code.gs`: **Manage deployments → Edit → New version → Deploy**.



## 3. Сайт (experimental)



У `sync-config.js` (див. `sync-config.example.js`) — **лише URL**, без секрету:



```javascript

window.SYNC_CONFIG = {

  enabled: true,

  url: 'https://script.google.com/macros/s/XXXX/exec'

};

```



Авторизація гравця: **нік + PIN** через кнопку **☁️ Увійти**. Секрет у коді сайту не зберігається.



## 4. Потік гравця



1. Заповнює прогнози **без входу** — прогрес у браузері.

2. **Увійти** або **Створити акаунт** (окремі кнопки; при закритті туру — діалог з двома вкладками).

3. **🔒 Закрити тур** → превʼю → підтвердження → POST (якщо увійшов).

4. Організатор **Approve** → гравець у лідерборді.

5. Забув PIN — **Вийти** → **Створити акаунт** з новим ніком. Один тур = один submit.



## 5. Модерація



1. Вкладка **players** → виділи рядок → **FIFA26 → Approve**.

2. **Reject** — відхилити гравця.



## 6. Вкладки



| Sheet | Призначення |

|-------|-------------|

| `players` | імʼя, pin_hash, status |

| `submissions` | кожен seal = рядок (купон + тур) |

| `log` | AUTH, SUBMIT, DUPLICATE_ROUND, … |



## 7. Перевірка

Версія backend (після кожного deploy):

```
https://script.google.com/macros/s/XXXX/exec?action=version
```

Має бути: `{"ok":true,"version":5}` — порівняй з `BACKEND_VERSION` у `Code.gs`.

Лідерборд (публічне читання):



```

https://script.google.com/macros/s/XXXX/exec?action=leaderboard

```



Admin ping (якщо задано SECRET у Script properties):



```

https://script.google.com/macros/s/XXXX/exec?action=ping&secret=YOUR_SECRET

```



## 8. Troubleshooting



1. Після seal без входу — лише локально; увійди ☁️ перед наступним seal.

2. Новий гравець у **лідерах** лише після **Approve**.

3. `Cannot call SpreadsheetApp.getUi()` — онови `Code.gs` і redeploy.

4. Тур не закривається сам — коли **усі матчі туру** пройшли −10 хв lock (або зіграні), тур **автозакривається**.

