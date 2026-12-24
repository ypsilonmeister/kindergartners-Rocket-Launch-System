# 🌅 朝のしたく タイマー

小学生の朝の支度をサポートするWebアプリです。  
時間内にすべてのタスクを終わらせることを目標に、楽しく朝の準備ができます。

## 機能

- ⏱️ **ビジュアルタイマー** — 残り時間が一目でわかる円形タイマー
- 📋 **4つのタスク** — 朝ごはん → 歯みがき → 着がえ → 準備
- 🔊 **音声サポート** — 残り時間の案内や励ましの声（Gemini TTS・Aoede で生成した音声クリップ47本を `audio/` に同梱。クリップの無い文は Web Speech API にフォールバック）
- 📊 **統計記録** — 過去の記録をグラフで表示、連続成功日数も
- 🎨 **2つのテーマ** — 🌈かわいい / 🚀ミッション（SpaceX風）

## 使い方

`index.html` をブラウザで開くだけ！  
サーバー不要、ライブラリ不使用。HTML + CSS + JS のみで動作します。

## ファイル構成

```
index.html  — アプリ本体
style.css   — スタイル（2テーマ含む）
app.js      — ロジック（タイマー、音声、統計）
audio/      — 生成音声クリップ47本と manifest.tsv（ファイル名・文面・声・モデル）
```

## PWA の更新と検証

プリキャッシュ対象を変更したリリースでは、同じコミットで `sw.js` のキャッシュ番号を上げます。ブラウザが新版を取得した後、アプリを開いているタブや PWA ウィンドウをすべて閉じ、開き直すと新版に切り替わります。

更新の回帰テストには、4 月版を含む Git 履歴、Node.js、Playwright の Chromium を使います。リポジトリ直下で実行します。

```sh
pwa_test_deps="$(mktemp -d)"
npm install --prefix "$pwa_test_deps" playwright@1.65.1
"$pwa_test_deps/node_modules/.bin/playwright" install chromium
NODE_PATH="$pwa_test_deps/node_modules" node --test
```
## テスト

Node.js 18 以降で `node --test` を実行してください。
