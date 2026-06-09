# Utopia-like Proxy

Utopia風のシンプルなWebプロキシサーバーです。トップページでURLを入力すると、サーバー側で対象ページを取得し、HTML内のリンクや画像URLを `/proxy?url=...` 形式に書き換えて表示します。

## 機能

- Node.js標準ライブラリだけで動作する軽量なHTTPプロキシ
- `public/index.html` / `public/styles.css` / `public/app.js` に分けたサイトUI
- `http://` と `https://` のみ許可
- HTMLの `href` / `src` / `action` をプロキシ経由URLに書き換え
- リダイレクト先もプロキシ経由URLに変換
- SSRF対策として、既定ではlocalhost・プライベートIP・リンクローカルIPを拒否
- 応答サイズ上限とアップストリームタイムアウトを環境変数で調整可能

## 必要条件

- Node.js 20以上

## 起動方法

```bash
npm start
```

既定では `http://localhost:8080` で起動します。

```bash
PORT=3000 npm start
```

## ファイル構成

```text
public/
  index.html   # プロキシサイトのHTML
  styles.css   # Utopia風の見た目
  app.js       # URL入力の簡易バリデーション
src/
  server.js    # 静的ファイル配信と /proxy ルート
```

## 使い方

1. ブラウザで `http://localhost:8080` を開きます。
2. 入力欄に `https://example.com` のようなURLを入力します。
3. `Open` を押すと `/proxy?url=https%3A%2F%2Fexample.com` 経由でページが表示されます。

## 設定

| 環境変数 | 既定値 | 説明 |
| --- | --- | --- |
| `PORT` | `8080` | プロキシサーバーの待受ポート |
| `PROXY_MAX_RESPONSE_BYTES` | `10485760` | HTMLレスポンスを読み込む最大バイト数 |
| `PROXY_REQUEST_TIMEOUT_MS` | `15000` | アップストリームリクエストのタイムアウト |
| `PROXY_ALLOW_PRIVATE` | 未設定 | `1` にするとprivate/local IPへの接続を許可（ローカル検証向け） |

## テスト

```bash
npm test
```

## 注意

このプロキシは学習・開発用途の最小実装です。公開運用する場合は、認証、レート制限、監査ログ、許可ドメインリスト、キャッシュ制御、法令・利用規約への適合確認を追加してください。
