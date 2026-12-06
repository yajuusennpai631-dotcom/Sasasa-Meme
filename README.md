# 佐々ミーム集

画像・動画を登録不要で投稿できる匿名メディアギャラリーです。

## 機能

- 登録不要の画像・動画投稿
- 新着順ギャラリー、ページネーション
- ブラウザ内での画像表示・動画再生
- 投稿通報
- 管理者による非公開化・削除API
- SQLiteによる投稿情報管理
- Railway Volumeへのメディア・DB永続保存

## 対応形式と容量

- 画像: JPEG / PNG / WebP（10MBまで）
- 動画: MP4 / WebM / MOV（50MBまで）

画像はSharpで向きを補正し、再エンコードしてメタデータを除去します。動画は再エンコードせず、そのまま保存します。位置情報などのメタデータを含む動画は投稿前に除去してください。

## ローカル起動

Node.js 22以上が必要です。

```bash
npm install
DATA_DIR=./data IP_HASH_SECRET=replace-this ADMIN_TOKEN=replace-this npm start
```

Windows PowerShell:

```powershell
$env:DATA_DIR="./data"
$env:IP_HASH_SECRET="replace-this"
$env:ADMIN_TOKEN="replace-this"
npm start
```

## Railway

1. GitHubリポジトリをRailwayに接続します。
2. アプリのルートにVolumeをマウントし、マウント先を `/data` にします。
3. 次の環境変数を設定します。
   - `DATA_DIR=/data`
   - `IP_HASH_SECRET`: 十分に長いランダムな秘密値
   - `ADMIN_TOKEN`: 管理API用の十分に長いランダムな秘密値
4. Start Commandは `npm start` です。
5. デプロイ後、公開ドメインを発行します。

## 管理API

`Authorization: Bearer <ADMIN_TOKEN>` ヘッダーが必要です。

- `GET /api/admin/reports`: 通報一覧
- `PATCH /api/admin/memes/:id/hide`: 投稿を非公開化
- `DELETE /api/admin/memes/:id`: 投稿とファイルを削除

管理API用のトークンをブラウザの公開コードに埋め込まないでください。

## 注意

- 投稿は公開されます。投稿する権利があるメディアのみ受け付けてください。
- 個人情報、本人の同意のない写真、嫌がらせ目的の投稿は禁止してください。
- IPアドレスは生の形では保存せず、投稿制限用のハッシュとして保存します。
- 現在の投稿制限は同一IPハッシュにつき1時間5件です。
- CAPTCHAは未導入です。公開前に必要に応じて追加してください。
- 動画は再エンコードしていないため、アップロード前のメタデータ確認が必要です。
- Railway Volumeの容量・バックアップ・費用を監視してください。
