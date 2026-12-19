# 🧸 熊熊 AI 會議室（Vercel 獨立版）

熊熊主持，ChatGPT、Gemini、Claude 與熊熊代班（原 Perplexity 座位）依序針對議題發言、
互相補充與挑戰；事實查證與總結都由主席按下按鈕才執行（ChatGPT 上網查證、
熊熊整理出結構化總結卡）。公開版、不用登入，任何人打開連結就能開會；
每位訪客只看得到自己開的會議。

開會時可選**會議目的**，員工分工與總結卡格式會跟著切換：

- **文件導讀**：熊熊導讀重點、ChatGPT 提煉結論、Gemini 條列對照、Claude 只指出
  待確認段落、代班補外部觀點；總結卡是文件在講什麼／重點整理／待確認事項，不表態
- **決策討論**（預設）：方案發想、整理比較、邏輯與風險、反方挑戰；
  總結卡含結論／共識／分歧／建議／風險／下一步／員工最終立場
- **風險審查**：Claude 主力找漏洞與最壞情況、ChatGPT 補救方案、Gemini 風險清單
  與影響範圍、代班外部稽核；總結卡以風險清單、嚴重程度、建議處置為主
- **腦力激盪**：ChatGPT 大量發想、代班反常規想法、Gemini 分類組合、Claude 輕量
  可行性提醒；總結卡以想法清單、最有潛力的幾個、下一步試驗為主

## 架構

- **Next.js（App Router）**：介面 + API routes，部署在 Vercel
- **Neon Postgres**（Vercel Marketplace 整合，免費方案）：存會議紀錄與發言佇列，
  資料表第一次使用時自動建立，不需要手動 migration
- **三家 AI**：伺服器端呼叫 OpenAI（方案發想＋網路搜尋查證）、Gemini（整理比較）、
  Anthropic（Claude 邏輯檢視；熊熊主持與熊熊代班也由 Anthropic API 扮演）
- **防濫用**：每 IP 每天會議上限、全站每日上限、每場插話上限、字數上限；
  IP 只存雜湊值。所有上限都可用環境變數調整（見 `.env.example`）

## 本機執行（模擬模式，不花 API 費用）

```bash
npm install
MOCK_AI=1 npm run dev
# 打開 http://localhost:3000
```

模擬模式的發言都是假的，畫面上方會有黃色橫幅標示，資料存在記憶體裡、重啟就消失，
只用來驗證流程。正式部署絕對不要設 `MOCK_AI`。

想在本機用真實 API：複製 `.env.example` 成 `.env.local`，填入 `DATABASE_URL` 與三家金鑰後 `npm run dev`。

## 部署到 Vercel（一步一步）

### 1. 把程式推上 GitHub

1. 到 [github.com](https://github.com) 註冊／登入，右上角 **＋ → New repository**
2. Repository name 填 `xiong-ai-meeting`，選 **Private** 或 Public 都可以，**不要**勾選
   「Add a README file」，按 **Create repository**
3. 在本機專案資料夾執行（把網址換成你的 repo）：

```bash
git init
git add .
git commit -m "熊熊 AI 會議室第一版"
git branch -M main
git remote add origin https://github.com/你的帳號/xiong-ai-meeting.git
git push -u origin main
```

> `.gitignore` 已排除 `.env*`，金鑰不會被推上去。推之前可以 `git status` 確認沒有 `.env.local`。

### 2. 在 Vercel 匯入專案

1. 到 [vercel.com](https://vercel.com)，用 GitHub 帳號登入（Hobby 免費方案即可）
2. **Add New… → Project**，找到 `xiong-ai-meeting`，按 **Import**
3. Framework 會自動偵測為 Next.js，設定都不用改，**先不要按 Deploy**，先做下一步

### 3. 安裝 Neon 資料庫（免費）

1. 專案建立後（或在匯入畫面先 Deploy 再回來也可以），進專案的 **Storage** 分頁
2. **Create Database / Marketplace** 裡選 **Neon**，方案選 **Free**
3. 連接到這個專案，Vercel 會自動把 `DATABASE_URL` 填進環境變數

### 4. 填入 API 金鑰（環境變數）

進專案 **Settings → Environment Variables**，逐一新增（Environment 選 Production）：

| 名稱 | 值 |
|---|---|
| `OPENAI_API_KEY` | 你的 OpenAI API 金鑰 |
| `GEMINI_API_KEY` | 你的 Gemini API 金鑰 |
| `ANTHROPIC_API_KEY` | 你的 Anthropic API 金鑰 |
| `IP_HASH_SALT` | 隨便一串隨機字（例如用密碼產生器產生） |

可選：`PER_IP_DAILY_MEETINGS`、`SITE_DAILY_MEETINGS` 等防濫用上限，見 `.env.example`。
其中 `PER_MEETING_FACTCHECKS`（預設 3）與 `PER_MEETING_SUMMARIES`（預設 5）限制同一場會議
重按「執行查證」／「重新總結」的次數，避免訪客繞過每日會議數上限反覆呼叫 API 燒額度。
金鑰只存在 Vercel 伺服器端，訪客看不到；不要把金鑰貼到任何聊天或程式碼裡。

### 5. 部署並驗證

1. 回到 **Deployments**，按 **Deploy**（或 **Redeploy**），等狀態變成 Ready
2. 打開產生的 `https://你的專案.vercel.app` 網址
3. **用無痕視窗**以訪客身分開一場快速會議，確認四位員工依序發言後停在「待查證」、
   按「執行查證」後查證報告有來源連結、再按「產生總結」出現總結卡；手機也打開看看版面
4. 在三家 API 後台確認用量有正常增加、每月上限都已設定

### 6. 之後更新程式

改完程式 `git push` 到 GitHub，Vercel 會自動重新部署，不用再手動操作。

### 自訂網域（可選）

專案 **Settings → Domains** 加入你自己的網域，照畫面指示到網域商設定 DNS 即可。
Vercel 本身不收費，網域註冊費另計。

## PDF 附件（不保存政策）

首頁「詳細設定」與會議室輸入區旁的迴紋針按鈕都可以上傳 PDF（每場最多 3 份、
每份最多 10MB、50 頁；掃描圖片型 PDF 沒有文字層，無法分析）。選好檔案先暫存在
輸入區（顯示「待送出」），按下送出／開始開會時才與文字、議題一併送出；送出後
全體員工發言、ChatGPT 查證與最後總結都會讀這份文件再討論。

個資安全設計：

- 原始檔案**只在上傳者的瀏覽器解析，完全不上傳伺服器**，伺服器只收到檔名、
  頁數、字數等中繼資料來寫附件訊息與計次數
- 解析出的文字只留在上傳者的瀏覽器分頁，員工發言時即時傳送，**不存 Neon**，
  重新整理頁面即消失；會議紀錄只留檔名、頁數、字數與員工的分析，不留原文
- 文字總量上限 60,000 字，超過僅讀取前段並提示；附件 chip 可隨時移除，
  移除後後續員工不再讀該份。注意費用：附件文字會在每位員工發言、查證與
  總結時各送一次，文件越長、模式越深入，API 用量倍增越明顯
- 暫存待送期間會議照常推進；若附件是在部分員工已發言後才送出，已發言者
  不會回溯重讀，畫面會提示可用 @ 追問，後續發言、追問、查證與總結則都會讀取。
  移除暫存附件不計入上傳份數，真正送出登記時才計數
- 注意：文件文字會送到 OpenAI／Gemini／Anthropic 三家 API 分析，這是必然的傳送；
  含身分證字號、帳號等高度敏感個資的文件，建議先遮蔽再上傳

## 匯出會議紀錄 PDF

- 按「匯出紀錄」可選**完整版**（會議資訊、總結卡、查證報告、全部發言）
  或**精簡版**（會議資訊、總結卡、待辦事項），產生整理過的 PDF 直接下載，
  檔名為「會議紀錄_議題_日期.pdf」；尚未產生總結時精簡版會提示先產生總結
- PDF 在瀏覽器端產生（pdf-lib 嵌入 Noto Sans TC 子集，文字可選取）；
  字型自帶於專案 `public/fonts/` 同源載入、零外部依賴，只在匯出時下載，
  不影響平常載入。附件只列檔名與頁數，不含原文
- 字型來源：Noto Sans TC（Google Fonts），授權為 SIL Open Font License 1.1，
  授權全文見 `public/fonts/OFL.txt`
- 「複製紀錄」維持文字版，方便貼到 LINE 或文件

## 費用說明

- **Vercel Hobby**：免費（個人、非商業用途），含每月 100GB 流量，個人專案綽綽有餘
- **Neon Free**：免費，每月 100 CU-hours 運算量、1GB 儲存；會議紀錄是文字，
  1GB 可存上萬場。超過免費額度是暫停服務、不是自動扣款
- **AI API 用量**：這是唯一真正的花費，開會的人越多花越多。請務必在
  OpenAI／Gemini／Anthropic 後台都設定好每月支出上限，當作最後防線；
  程式內的每日會議上限可以再調低來控制速度

## 疑難排解

- **畫面顯示「尚未設定完成」**：環境變數還沒填齊。填好後要到 Deployments 按
  **Redeploy** 才會生效（改環境變數不會自動套用到已部署的版本）
- **員工發言失敗／逾時**：畫面會顯示哪位員工失敗並提供「重新呼叫」；
  若一直失敗，去該家 API 後台確認金鑰有效、額度沒用完、每月上限沒被觸發。
  回覆因過長被截斷時系統會先自動以更高上限＋精簡要求重呼叫一次，
  重試仍截斷才會顯示失敗（四位員工、查證與總結都適用）
- **模型不存在（404）**：各家模型會更新換代，用 `OPENAI_MODEL`／`GEMINI_MODEL`／
  `ANTHROPIC_MODEL` 環境變數改成目前可用的模型名稱後 Redeploy
- **資料庫連不上**：確認 Storage 分頁的 Neon 已連接到專案、`DATABASE_URL` 存在；
  資料表會自動建立，不需要手動建
- **想暫停公開使用**：把 `SITE_DAILY_MEETINGS` 設成 `1`（或到 Vercel 專案
  Settings 把 Production 部署移除），訪客會看到「今天額度用完」
