# CC-Viewer

🌐 **ウェブサイト＆機能ツアー: [weiesky.github.io/cc-viewer](https://weiesky.github.io/cc-viewer/)** — 18言語対応。


Claude Code をベースに、自身の開発経験を蒸留・蓄積した Vibe Coding ツール：

1. 能力の上限を引き上げる：/ultraPlan、/ultraReview をローカルで実行でき、プロジェクトのコードを Claude のクラウドに完全にさらさずに済みます；
2. マルチデバイス同時対応：ローカルネットワーク内でモバイル端末からのプログラミングが可能、Web 版はあらゆるシーンに自動適応し、ブラウザ拡張や OS の画面分割への組み込みも容易、ネイティブインストーラーも提供します；
3. 完全なログトレース：Claude Code のペイロードを丸ごと傍受・解析できる機能を提供し、ロギング、問題分析、学習、リバースエンジニアリングに最適です；
4. 学習・経験の共有：多くの学習資料や開発経験を蓄積しています（システム各所の「?」アイコンをご覧ください）；
5. ネイティブ体験の維持：Claude Code の能力を強化するのみで、コアには一切実質的な変更を加えず、ネイティブ体験を保ちます；
6. サードパーティモデル対応：deepseek-v4-\*、GLM 5.1、Kimi K2.6 に対応、cc-switch 機能を内蔵しており、サードパーティツールにいつでもホットスイッチ可能です；また、ホットスイッチはロールごとのソース指定にも対応しており、Main Agent、Sub-Agent、Teammate がそれぞれ異なるプロキシプロファイルを使用できます（デフォルト：Main Agent に従う）。Main Agent が公式エンドポイントの内蔵 Default を使用している場合、ロール割り当ては非表示となり、保存済みの割り当ては休眠状態のままになります。

<img width="860" alt="cc-viewer — deploy once, share with every device" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-share.svg" />

[English](../README.md) | [简体中文](./README.zh.md) | [繁體中文](./README.zh-TW.md) | [한국어](./README.ko.md) | 日本語 | [Deutsch](./README.de.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Italiano](./README.it.md) | [Dansk](./README.da.md) | [Polski](./README.pl.md) | [Русский](./README.ru.md) | [العربية](./README.ar.md) | [Norsk](./README.no.md) | [Português (Brasil)](./README.pt-BR.md) | [ไทย](./README.th.md) | [Türkçe](./README.tr.md) | [Українська](./README.uk.md)

## Config Convergence & Cloud Sync (design doc)

How local config maps to a cloud database and the cloud-sync model (cloud-authoritative, local read-only fallback) is described in [Config Convergence & Cloud-Sync Advisory](./config-cloud-sync.md) ([中文](./config-cloud-sync.zh.md)). This is a proposal, not yet implemented.

Reverse-proxy base URL (CCV_BASE_URL): [docs/base-url.md](./base-url.md) ([中文](./base-url.zh.md)) — serve cc-viewer under a public URL path prefix (Host allowlist, WS upgrades, share/QR links follow automatically).

Remote prompt injection (POST /api/remote-prompt): [docs/remote-prompt.md](./remote-prompt.md) ([中文](./remote-prompt.zh.md)) — let an external script/agent write a prompt into a running session by project / sessionId / instanceKey, queued (btw) or interrupting (force).
* **Assistant-text stream (SSE):** `GET /api/external/assistant-stream?session=<uuid>` or `?project=<name>` lets a third party subscribe to mainAgent assistant text in real time (history replay then live). See [Assistant stream](./assistant-stream.md) ([中文](./assistant-stream.zh.md)).
* **Create workspace:** `POST /api/workspaces/create` (the HTTP mirror of `ccv --cwd`) creates a folder `${projectName}` under the workspace base (`CCV_WORKSPACES_ROOT`, default `~/cc-viewer-workspaces`), registers it, and spawns a child with that folder as its cwd — create + open, broadcasting `workspace_started`. See [Create workspace](./workspace-create.md) ([中文](./workspace-create.zh.md)).

## 使い方

### 前提条件

* Node.js 22.19.0+ がインストール済みであることを確認してください；[ダウンロードしてインストール](https://nodejs.org)
* Claude Code がインストール済みであることを確認してください；[インストールガイド](https://github.com/anthropics/claude-code)

### ccv のインストール

#### npm でインストール

```bash
npm install -g cc-viewer --registry=https://registry.npmjs.org
```

#### Homebrew でインストール（macOS / Linux 推奨）

```bash
brew tap weiesky/cc-viewer
brew install cc-viewer
brew upgrade cc-viewer   # アップデート用 — brew インストールの ccv を npm install -g でアップグレードしないでください
```

#### pnpm でインストール（グローバル）

```bash
pnpm add -g cc-viewer
pnpm add -g cc-viewer@latest   # アップデート用 — pnpm インストールの ccv を npm install -g でアップグレードしないでください
```

### 起動方法

ccv は claude のドロップイン代替です。すべての引数を claude にパススルーしつつ、Web Viewer を同時に起動します。

```bash
ccv                    # == claude（インタラクティブモード）
```

私が最もよく使うコマンドは：

```
ccv -c --d             # == claude --continue --dangerously-skip-permissions
                       # ccv は Claude Code のすべての起動引数をパススルーします — お好みで自由に組み合わせてください
```

特定のフォルダで起動するには — 存在しなければ自動作成されます — `--cwd` を使います:

```bash
ccv --cwd my-project     # mkdir -p ./my-project して移動し、起動
```

プログラミングモードで起動すると、Web ページが自動的に開きます。

cc-viewer はネイティブデスクトップアプリも提供しています：[ダウンロードページ](https://github.com/weiesky/cc-viewer/releases)

### SDK モード (headless, `ccv --sdk`)

`ccv --sdk` は、インタラクティブなターミナルではなく Agent SDK を通じてセッションを実行します — 主 PTY はなく、メッセージは Web UI から送信され、その他すべて(セッションログ、ストリーミングのタイプライター効果、使用量統計)はターミナルモードと同じように動作します。ヘッダーには引き続き「ターミナル」ボタンがありますが、これはプロジェクトの PTY ではなく、独立したスクラッチのマルチタブシェル(SDK セッションとは無関係)を開きます。

```bash
ccv --sdk                # ヘッドレスセッション; ブラウザからチャット
ccv --sdk -c             # 直近のセッションを継続
ccv --sdk --model sonnet # モデルを選択
```

承認(Bash/Edit/Write/WebFetch/…)は、許可 / 拒否 / セッション中許可 の形式でブラウザに表示され、`AskUserQuestion` / プランのプロンプトはモーダルとして表示されます。`rm -rf`（ファイル削除）や `npm publish` などの高リスクコマンドは既定でハードブロックされます — `--d` でも同じです。このゲートを解除するのは、明示的な権限レベル「完全自動承認」のみです（隔離コンテナ向け）。`@anthropic-ai/claude-agent-sdk` パッケージが必要です(cc-viewer に同梱); 利用できない場合はターミナルモードにフォールバックします。

### 1.7.0 へのアップグレード（ログ形式 v2）

1.7.0 以降、ログは単一の `.jsonl` ファイルではなくセッションごとのディレクトリ形式（wire-format v2）で保存され、ディスク使用量が約 90% 削減されます。既存の v1 `.jsonl` ファイルが変更・削除されることはありません。ログダイアログはデフォルトで v2 セッションを一覧表示し、小さな「レガシー（v1）ログを表示」という項目（古いファイルが存在する間だけ表示されます）から v1 ビューを開いて、閲覧・移行・削除できます。起動時にレガシーログが見つかると、cc-viewer はワンクリック移行を提供します（`claude -c` で古い会話を継続する場合は、会話の前半が古いファイルに保存されているため、移行を強くおすすめします）。ターミナルから移行することもできます：

```bash
ccv convert <project>   # 1 つのプロジェクトを移行
ccv convert --all       # すべてのプロジェクトを移行
ccv verify <v1-file>    # v1 ファイルを変換後のセッションと照合
```

セッションが golden 検証に通らない場合、移行全体を失敗させる代わりに `sessions-quarantine/` に保留して検査できます。ほかのセッションはそのまま移行されます。

### ロガーモード

ネイティブの claude ツールや VS Code 拡張機能を引き続き好む場合は、このモードを使用してください。

このモードでは、`claude` を起動すると自動的にロギングプロセスが開始され、リクエストログが \~/.claude/cc-viewer/*yourproject*/sessions/ 以下のセッションごとのディレクトリ（wire-format v2）に記録されます。

ロガーモードを有効にする：

```bash
ccv -logger
```

コンソールが具体的なポートを出力できない場合、デフォルトの最初のポートは 127.0.0.1:7008 です。複数のインスタンスが存在する場合は 7009、7010 のように順次ポートを使用します。

ロガーモードのアンインストール：

```bash
ccv --uninstall
```

### トラブルシューティング

起動できない問題に遭遇した場合、究極のトラブルシューティング方法があります：
ステップ 1：任意のディレクトリで Claude Code を開きます；
ステップ 2：Claude Code に次の指示を与えます：

```
cc-viewer という npm パッケージをインストールしましたが、ccv を実行しても正常に動作しません。cc-viewer の cli.js と findcc.js を確認し、具体的な環境に応じてローカルの Claude Code のデプロイ方式に合わせて適合させてください。変更範囲はできる限り findcc.js に限定してください。
```

Claude Code に自身で問題を診断させることは、誰かに尋ねたりどんなドキュメントを読んだりするよりも効果的です！

上記の指示が完了すると、findcc.js が更新されます。プロジェクトが頻繁にローカルデプロイを必要とする場合、またはフォークしたコードがしばしばインストールの問題に直面する場合、このファイルを保持しておくとよいでしょう。次回は単にコピーするだけで済みます。現段階では、Claude Code を使用している多くのプロジェクトや会社が Mac ではなくサーバー側のホスト環境にデプロイしているため、私は今後の cc-viewer ソースコード更新の追跡を容易にするために findcc.js を分離しました。

注意：本アプリは claude-code-switch、claude-code-router と競合します。プロキシの競合問題があるため、使用時には必ず claude-code-switch、claude-code-router を無効化してください。cc-viewer 内部にプロキシのホット更新機能が提供されており、それらの代替として利用できます。

### その他の補助コマンド

参照：

```bash
ccv -h
```

### サイレントモード (Silent Mode)

デフォルトでは、`ccv` は `claude` をラップする際にサイレントモードで実行され、ターミナル出力をクリーンに保ち、ネイティブ体験と一貫性を持たせます。すべてのログはバックグラウンドでキャプチャされ、`http://localhost:7008` で閲覧できます。

設定が完了したら、通常通り `claude` コマンドを使用してください。`http://localhost:7008` にアクセスして監視インターフェイスを開けます。

## 機能

### スケジュールタスク

(+) メニュー（チャット入力バーまたはターミナルツールバー）から **スケジュールタスク** を開き、プロンプトをスケジュール実行できます：プリセット（毎時/毎日/平日/毎週）、カスタム 5 フィールド cron、または一回限りの時刻。タスクは現在のセッションにプロンプトを注入するか、新しい独立したヘッドレスセッション（SDK モードのみ）を開始します。タスクはプロジェクトごとに保存され、サーバーのタイムゾーンで小さなジッター付きでスケジュールされます。プロセス間ファイルロックにより二重実行を防ぎ、再起動やスリープ後は 7 日以内の直近の取りこぼしを補完します。**今すぐ実行**、一時停止/再開、削除、直近 20 回の実行履歴が可能です。注意：タスクは `ccv` が動作している間のみ実行されます。 タスクのプロンプトは UltraPlan 入力パネルを再利用します：エキスパートテンプレートタブ（デフォルトは「空テンプレート」、ラップなし）を選択し、画像/添付ファイルを貼り付け・アップロードできます。テンプレートのラップとパス接頭辞は実行時に組み立てられます。

### プログラミングモード

ccv で起動すると、次のものが確認できます：

<img height="765" width="1500" alt="image" src="https://github.com/user-attachments/assets/ab353a2b-f101-409d-a28c-6a4e41571ea2" />

編集完了後にすぐコード diff を表示できます：

<img height="728" width="1500" alt="image" src="https://github.com/user-attachments/assets/2a4acdaa-fc5f-4dc0-9e5f-f3273f0849b2" />

ファイルを開いて手動でコーディングすることもできますが、手動コーディングは推奨しません — それは旧式のコーディングです！

### モバイルプログラミング

QR コードをスキャンしてモバイル端末からコーディングすることもできます：

<img height="1460" width="3018" alt="image" src="https://github.com/user-attachments/assets/8debf48e-daec-420c-b37a-609f8b81cd20" />

<img height="790" width="1700" alt="image" src="https://github.com/user-attachments/assets/da3e519f-ff66-4cd2-81d1-f4e131215f6c" />

モバイルプログラミングの想像を満たします。さらにプラグイン機構もあります — 自分のコーディング習慣に合わせてカスタマイズが必要な場合は、今後のプラグイン hook の更新にご期待ください。

### モデル別システムプロンプト

**システムプロンプトを編集**モーダル（ハンバーガーメニュー → システムプロンプトを編集）はタブ形式になっています：

* **デフォルト**タブ：現在のワークスペースに `CC_SYSTEM.md`（上書き）または `CC_APPEND_SYSTEM.md`（追記）を書き込み、次回の ccv 起動時に注入します。
* **モデルタブ**：名前でモデルを追加し（`opus`、`Gemini3` など）、スコープを **グローバル**（`~/.claude/cc-viewer/system_prompt/`）または **ワークスペース**（`<project>/system_prompt/`）から選びます。各タブに独自の追記/上書きスイッチとプレビューがあります。マッチはまず解決されたモデル ID 内のファミリーを特定し（名前がファミリーと一致する必要があり、大文字小文字と `vendor/` などのベンダー接頭辞は無視）、バージョンは同一ファミリー内での並び替えにのみ使われマッチを失敗させません。`opus` は `claude-opus-4-8[1m]` にマッチし、`deepseek-v4-flash` エントリは `vendor/DeepSeek-V4.1-Flash-1017` にも適用されます。ワークスペースがグローバルより優先、最も長い名前が勝ち、マッチしたエントリはデフォルトのファイルを完全に置き換えます。
* **ビルトインプリセット**：Kimi、DeepSeek、Qwen、GLM の各モデルファミリーに深度適合した調整済み system prompt です——解決されたモデルが一致し、かつ自分のエントリが一致しない場合に自動注入されます（自分のファイルが常に優先）。タブの × でビルトインを無効にできます。
* system テキストはセッション中のメインモデルのホットスイッチに追随し、（セッション、モデル）単位で固定されます（KV キャッシュの再構築は切り替え時の一度だけ）。タブを空で保存するとエントリを削除します。`CCV_DISABLE_AUTO_SYSTEM_PROMPT=1` ですべての自動注入を無効化でき、`CCV_DISABLE_LIVE_SYSTEM_PROMPT=1` でセッション中の追随のみを無効化できます。

### ロガーモード（Claude Code の完全な会話を閲覧）

<img width="860" alt="cc-viewer — wire-level capture and packet decomposition" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-proxy.svg" />

* Claude Code が送信するすべての API リクエストをリアルタイムにキャプチャし、編集・改竄されていない原文を保証します（これは非常に重要です！！！）
* Main Agent と Sub Agent のリクエストを自動的に識別・ラベリング（サブタイプ：Plan、Search、Bash）
* MainAgent リクエストは Body Diff JSON をサポートし、前回の MainAgent リクエストとの差分（変更/追加フィールドのみ）を折りたたみ表示します
* 各リクエストには Token 使用統計がインラインで表示されます（入出力 Token、キャッシュ生成/読み取り、ヒット率）
* Claude Code Router (CCR) やその他のプロキシシナリオとの互換性 — API パスパターンによるマッチングでフォールバックします

<a href="https://www.star-history.com/?repos=weiesky%2Fcc-viewer&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&theme=dark&legend=top-left" />

    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left" />

    ![Star History Chart](https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left)
  </picture>
</a>

## License

MIT
