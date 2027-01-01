# 《午夜特快》公開開房同回退指引

呢份指引講緊程式支援嘅設定。實際開放狀態要查已部署嘅 Worker。作品集嘅 S3／CloudFront 發布同 `cluedo.hillmanchan.com` 分開，單靠推送作品集唔會更新遊戲站。

## 開放前

1. 核對 Cloudflare 帳戶方案同當日剩餘用量，睇埋同一帳戶其他專案。記低現行版本同設定。處理密鑰、改方案同發布前，先確認獲授權嘅範圍。
2. 按 [README 本機檢查](README.md#local-development) 跑測試、獨立房間測試同部署預演。正式環境唔好設定 `LOCAL_TEST`。本機略過驗證，唔代表正式 Turnstile 已測通。
3. 喺 [Turnstile 控制台](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/) 建立 Managed widget，主機名填 `cluedo.hillmanchan.com`。依照下表設定同一個 Worker。

| Worker 設定 | 用途 |
| --- | --- |
| `HOST_KEY` | 私人開房用嘅 Worker Secret，保留原有值。 |
| `TURNSTILE_SECRET` | Worker Secret，只供伺服器向 Cloudflare 驗證。 |
| `TURNSTILE_SITE_KEY` | 同一個 widget 嘅 site key。部署時存成 Worker Secret，前端驗證會用到呢個公開值。 |
| `PUBLIC_ROOMS` | `wrangler.jsonc` 入面嘅一般字串變數。版本庫設為 `"1"`。如要先試私人開房，部署時用 `"0"`。 |

首次設定時，喺版本庫同公開目錄以外準備只有獲授權人員可讀嘅臨時檔案。喺 [Wrangler 部署指令](README.md#publishing) 加上 `--secrets-file` 同檔案路徑，傳入要設定嘅 Worker Secrets。已有 `HOST_KEY` 就保留，唔使重新輸入。唔好將密碼或驗證密鑰寫入前端、Wrangler 設定檔、版本庫、日誌或邀請連結。

只有 `PUBLIC_ROOMS="1"` 同兩個 Turnstile 值齊備，瀏覽器先會收到公開 site key。否則 `GET /api/rooms/config` 會傳回 `{"siteKey":null}`，有 `HOST_KEY` 嘅房主仍可開房。每次部署前核對版本庫設定，避免覆蓋喺控制台臨時關閉嘅開關。

## 分階段驗證

1. 先測私人模式。開一局單人遊戲，寫筆記，閂瀏覽器，再用同一個設定檔開首頁繼續。確認手牌、回合、筆記一致，單人流程冇呼叫 `/api/rooms/*`。檢查獨立筆記頁同不存在嘅路徑（404）。
2. 用私人房主密碼開房，喺另一個瀏覽器設定檔用六字母房號加入。確認邀請連結只包含房號，重新連線可取回原座位。正式開房測試都會用當日名額。
3. 獲准開放公眾開房後，用 `PUBLIC_ROOMS="1"` 同兩個 Turnstile 值部署。用新瀏覽器設定檔揀「建立房間」，確認 `GET /api/rooms/config` 提供公開 site key。`POST /api/rooms/ticket` 會將驗證碼同訪客 IP 交畀 [Siteverify](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)。伺服器核對驗證結果、主機名同 `create_room` 動作後，先會發出一次性開房票。開房票有效 90 秒，唔會預留房間，成功開房先佔名額。朋友用房號加入，唔需要房主密碼。
4. 檢查私人開房仍然可用，遊戲結束後舊房號失效。滿房、超額、驗證失敗同過期測試喺隔離環境做，唔好用正式站耗盡配額。

## 限制同監察

- 全站同時最多 5 房，候車室都計。公開同私人開房共用每日 150 間新房名額。每日計數喺 UTC 00:00（香港朝早 8 點）重設。關房只會騰出同時使用嘅名額。
- 同一 IP 喺同一個 Cloudflare 節點，每分鐘申請開房票同連線到 `/api/rooms/new` 各限 5 次。所有 WebSocket 升級合計每分鐘 60 次，包括入房同重連。[邊緣限流](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) 係約數，共用網絡嘅人會共用額度。每個座位最多累積 32 次操作，每秒回復 2 次。
- 候車室得房主一個真人時，閒置 10 分鐘關房。有其他真人就 15 分鐘。開局後係 60 分鐘。所有真人意外斷線最多保留 120 秒，原有閒置期限照計。最後一人主動離開、房主關房或完場就即時釋放房間。
- Worker 設定關閉咗每次呼叫嘅自動記錄（`invocation_logs: false`）。喺日誌搜尋 `Cluedo estimated SQLite writes`，留意當日估計寫入達 **50,000、70,000、90,000 行**嘅警告。50,000 行時對照 Cloudflare 實際用量。70,000 行起暫停所有新開房，留空間畀現有房間繼續運作同清理。90,000 行要即時檢查帳戶剩餘額度同異常流量。呢啲警告只寫日誌，唔會自動寄電郵，亦唔保證帳單封頂。詳見[用量估算](cloudflare-cost.zh-HK.md)。

## 回退

如果公開驗證出問題或流量異常，**保留呢版程式，將 `PUBLIC_ROOMS` 改返 `"0"`**。舊版可能將新增嘅 `!station` 用量紀錄誤當成房間。發布相應設定後，用全新分頁確認只剩私人開房，再測試現有房間重新連線同單人續玩。保留原有 `HOST_KEY`、Durable Object 綁定同儲存資料。關閉公開開房唔會退回已使用嘅額度，私人開房仍受相同名額同用量限制。
