# slider

Markdown でスライドを書き、Chromium で描画して HTML / PDF / PNG / PPTX に書き出すツール。

[English](README.md)(正本。この日本語版は遅れることがある。ドキュメントは英語のみ)

```markdown
---
theme: minimal
title: 発表タイトル
---

::slide{layout=title}

# {{title}}

---

# キャッシュで p95 が 40% 下がった

- 読み込みの 8 割が同じキー
- TTL 60 秒でヒット率 92% {.lead}

:::diagram{type=process}
- 計測
- 仮説
- 検証
:::/diagram
```

- **構造は本文、見た目はテーマ**: 本文にはレイアウト名・スロット名・スタイル名だけを書き、色・大きさ・配置はテーマ(YAML + CSS)が決める
- **溢れたら自動で縮小**(fit)、**段階表示**(steps)、**発表者ツール**、数式(KaTeX)、コードハイライト(Shiki)、図テンプレート、Mermaid
- **include・コンポーネント・挿入ルール** で再利用(目次も Markdown のテンプレート)
- **描画パスは 1 本**: プレビュー・発表・書き出しが同じページを同じ renderer で描く(見たとおりに書き出される)
- **ブラウザの GUI エディタ**(CodeMirror + ライブプレビュー、ソースとスライドの相互ジャンプ、補完、配置した box のドラッグ・リサイズとスマートガイド)
- **欠けていても壊れない**: 未知の記法・足りないテーマ定義は警告して描画を続ける

## インストール

必要なもの: Node.js 22 以上。

**npm から**:

```sh
npm install -g slider-cli
slider setup        # 書き出し用の Chromium をダウンロード(初回のみ。--browser chrome なら不要)
```

デッキのプロジェクトごとに版を固定するなら `npm install -D slider-cli`(`slider init` の Makefile は `node_modules/.bin/slider` を優先する)。

**リポジトリから**(pnpm が要る):

```sh
git clone https://github.com/mkyt/slider.git && cd slider
pnpm install && pnpm build
pnpm slider setup                         # 書き出し用の Chromium
cd packages/cli && pnpm add -g "link:$PWD"  # `slider` を PATH に
```

初回は `pnpm setup` で pnpm のグローバル bin を PATH に入れておく(入っていないと `pnpm add -g` が止まる)。`slider` は手元のリポジトリへのリンクなので、`pnpm build` すればすぐ反映される。

`--browser chrome` を付ければ、slider の Chromium の代わりにインストール済みの Chrome で書き出す。配布の検討は [docs/distribution.md](docs/distribution.md)、リリースの手順は [docs/releasing.md](docs/releasing.md)、変更履歴は [CHANGELOG.md](CHANGELOG.md)。

## はじめる

```sh
slider init my-talk        # slides.md, Makefile, .gitignore, components/, AGENTS.md + AI 用スキル + .mcp.json
cd my-talk
make dev                   # GUI エディタ(エディタ + ライブプレビュー)
make show                  # スライドショー(保存すると再描画。p で発表者ツール)
make pdf                   # out/slides.pdf
make help                  # ほかのターゲット
```

`slider init` のオプション:

| オプション | 内容 |
|---|---|
| `-t, --title` / `-a, --author` | frontmatter の値(既定: ディレクトリ名 / `git config user.name`) |
| `--deck <file>` | デッキのファイル名(既定 `slides.md`) |
| `--theme <name>` | 組み込みテーマ名、または新しいローカルテーマ名(`themes/<name>/` に `extends: minimal` で minimal を引き継ぐテーマを作る) |
| `--plugin` | デッキローカルのプラグインの例(`plugins/badge.mjs`)を足す |
| `--no-ai` | AI エージェント用のファイル(`AGENTS.md`・`.agents/skills/slider-deck/`・`CLAUDE.md`・`.mcp.json`)を入れない |
| `-f, --force` | 既存のファイルを上書きする(既定では残してスキップ) |

## コマンド

| コマンド | 内容 |
|---|---|
| `slider init [dir]` | デッキのプロジェクトを作る |
| `slider setup` | 書き出し用の Chromium をダウンロード |
| `slider --version` | 版 |
| `slider dev deck.md [--open] [--edit]` | プレビューサーバ(ライブリロード・警告オーバーレイ)。`--edit` で GUI エディタ |
| `slider export deck.md --pdf --png --pptx [-o out] [--steps=all] [--scale 2]` | 書き出し(headless Chromium) |
| `slider export deck.md --handout --notes [--range 1,6-8]` | 配布用 PDF(スライドとノート、A4)と、ノートの Markdown。`--range` はどの書き出しでもスライドを絞る |
| `slider build deck.md [-o dist] [--bake-fit]` | 静的 HTML(`index.html` を直接開ける) |
| `slider doctor deck.md [--no-render] [--fit-below 0.9]` | 点検: コンパイル・描画の警告、字形欠け、リモート画像、未使用ファイル。`--fit-below` で fit が縮小したスロットの一覧 |
| `slider steps deck.md [--range 3-5] [--json]` | スライドごとに各 step で何が起きるかを行番号つきで一覧(ブラウザ不要) |
| `slider styleguide [theme] [-o styleguide.md]` | テーマの全レイアウト・スタイルを並べたデッキを書き出す |
| `slider mcp [deck] [--root dir]` | AI エージェント向けの MCP サーバ(stdio): スライドの点検・描画([docs/mcp.md](docs/mcp.md)、英語) |

### 発表中のキー

| キー | 動作 |
|---|---|
| → / Space / PageDown / Enter | 次の step(最後なら次のスライド) |
| ← / PageUp / Backspace | 前の step |
| ↓ / ↑ | 次 / 前のスライド |
| Home / End | 最初 / 最後 |
| `o` / Esc | 全スライドの一覧(矢印 + Enter かクリックで移動、Esc で戻る) |
| `g` | 移動: 番号・`スライド.step`(`5.2`)・スライドの id |
| `f` | フルスクリーン |
| `b` / `.` | 画面を暗転(発表者ツールからも) |
| 左右のスワイプ | 次 / 前の step(タッチ画面) |
| `p` | 発表者ツール(次のスライド・ノート・タイマー)を別ウィンドウで |
| `w` | 警告パネル(dev のみ) |

## 記法の早見

| 書きたいもの | 記法 |
|---|---|
| スライドの区切り | `---` だけの行 |
| レイアウト | `::slide{layout=two-col ratio=2:1}`(スライドの先頭) |
| スロット | `:::right` … `:::/right`(最初の見出しは自動で title) |
| 改行 | そのまま改行(フロントマター `breaks: false` で行をつなげる) |
| 段落スタイル / 文字スタイル | `段落 {.lead}` / `:accent[強調]` |
| 暗いスライド、写真の上の文字 | `::slide{style=inverse}`、`::slide{bg=photo.jpg style=on-photo}`(テーマの `slide-styles`) |
| 発表者ノート | `::notes[...]` / `:::notes` … `:::/notes` |
| 段階表示 | `:::steps` + 箇条書き、`:::step{at=2 until=4}`、`:::steps{style=dim}`(過去の段階を薄く。テーマの `step-styles`)、ノートの `[step]` |
| コードの行の強調 | ` ```ts {2-3\|5\|all} `(`\|` ごとに 1 step)、` ```ts {2,4 lines=true start=10} ` |
| 図 | `:::diagram{type=process\|cards\|matrix\|cycle\|hierarchy}` + 箇条書き、` ```mermaid ` |
| 数式 | `$...$` / `$$...$$` |
| キャプションつきの図 | 1 行に `![キャプション](fig.png)`(alt がキャプションになる) |
| 脚注・引用文献 | `本文[^1]` + `[^1]: Smith 2020.`(注はスライドの下端に) |
| 画像の一部 | `![](fig.png){crop=0,50,50,0}`(上・右・下・左から切る %) |
| 下付き・上付き | `H~2~O`、`10^-3^`(取り消し線は `~~…~~`) |
| 変数 | `{{title}}`、`{{slide.number}}`、`{{section.title}}` |
| 任意のスライドで章を開始 | `::slide{section="第2章"}`(以降のスライドが `{{section.title}}` を引き継ぐ) |
| 章の中の節 | `::slide{section="2.1 方法" level=2}`(`::agenda` では字下げして表示) |
| ファイル分割 | `::include{src=sections/02.md}` |
| コンポーネント | `components/<name>.md` に書いて `:::name{...}` で呼ぶ |
| 図の配置 | `![](fig.png){x=1120 y=360 w=640}`(`anchor`、`col=8..12 row=2..5`、`reserve=right`、`wrap=right`)。画像以外は `:::box{x y w}` … `:::/box` |
| 図の上の注記 | `![](fig.png){#fig}` + `:::box{frame=#fig x=62% y=20%}` … `:::/box`(図が動いても付いていく) |
| 枠付きのブロック | `:::block{style=callout}` … `:::/block` |
| スロットの中の段組み・カード | `:::cols{ratio=2:1}` … `:::/cols`、`:::grid{cols=3}` … `:::/grid`(セルは箇条書きの項目、なければブロック 1 つずつ。複数のブロックのセルは `:::block` で包む) |
| 段階ごとにその場で差し替え | `:::swap` + 図の箇条書き(1 つずつ表示) |
| ブロックを閉じる | `:::/name` で、開いている一番内側の `name` を閉じる(推奨。`:::` だけなら一番内側のブロックを閉じる)。コロンの数を数えずに入れ子にできる |

`![](fig.png){upscale align=center}` で図全体をスロットの空き領域まで拡大し、`::slide{layout=media side=left ratio=2:1}` で写真と本文の左右比を指定できます。

レイアウトは `title` / `section` / `content`(既定)/ `two-col` / `compare` / `media` / `statement` / `agenda` / `blank`。詳しくは [デッキの書き方(AI 向けスキル)](packages/cli/templates/skills/slider-deck/reference.md) と [言語リファレンス(英語)](docs/language.md)。完全な例は [examples/demo.md](examples/demo.md)。

## AI に書かせる

`slider init` はデッキのプロジェクトに、特定のエージェントに依存しない形で書き方の指示を入れる。

| ファイル | 読むもの |
|---|---|
| `.agents/skills/slider-deck/`(`SKILL.md` + `reference.md`) | スキル本体: 記法・書き方の基準・点検手順。Agent Skills の形式(frontmatter 付き Markdown)なので、対応していないエージェントにも普通の文書として読める |
| `AGENTS.md` | Codex・Cursor・GitHub Copilot・Gemini CLI など多くのエージェントが読む指示ファイル。スキルを読むよう指示し、要点を書く。既存の `AGENTS.md` には節を 1 回だけ追記する |
| `CLAUDE.md` | `@AGENTS.md` だけ(Claude Code は AGENTS.md を直接は読まない)。既存なら触らない |
| `.claude/skills/slider-deck` | `.agents/skills/slider-deck` へのシンボリックリンク(Claude Code のスキルとして自動で使われる。リンクを作れない環境ではコピー) |
| `.mcp.json` | [MCP サーバ](#mcp-サーバ)(`slider mcp`、デッキ指定なし: フォルダ内のすべてのデッキを扱う)を Claude Code など、このファイルを読むクライアントに登録する。既存の `.mcp.json` には `slider` のサーバだけを足し、ほかのサーバは残す |

エージェントはスキルを読んで本文を書き、`slider doctor` と `slider export --png` の画像で確かめる。スキルの原本は [packages/cli/templates/skills/slider-deck/](packages/cli/templates/skills/slider-deck/SKILL.md)。このリポジトリでも同じ構成(`AGENTS.md`、`.agents/skills/` → 原本、`CLAUDE.md` → `@AGENTS.md`)。

### MCP サーバ

`slider mcp` は、スライド単位で働くツールをエージェントに渡す: デッキの目次、スライドを画像に描画して見せる、step の一覧、`slider doctor` の点検。サーバはファイルを変更しない。デッキの編集はエージェント自身の機能で行う。スキルのファイルがないエージェント向けに、本文も配る。Claude Code なら:

```sh
claude mcp add slider -- slider mcp
```

(`slider init` で作ったプロジェクトには `.mcp.json` として入っている。)

サーバはフォルダ内のすべてのデッキを扱う(`list_decks`)ので、講義の別バージョンなど複数のデッキがあっても登録は 1 つでよい。

ほかのクライアントの設定とツールの一覧は [docs/mcp.md](docs/mcp.md)(英語)。

## ドキュメント

| 文書 | 内容 |
|---|---|
| [docs/themes.md](docs/themes.md) | テーマの書き方 |
| [docs/plugins.md](docs/plugins.md) | プラグインの書き方 |
| [docs/mcp.md](docs/mcp.md) | AI エージェント向けの MCP サーバ |
| [HACKING.md](HACKING.md) | 開発者向け: 構成・処理の流れ・開発手順・テスト |
| [docs/language.md](docs/language.md) | 言語リファレンス(文法・名前・診断コード) |
| [docs/design.md](docs/design.md) | 設計書(アーキテクチャと決定の理由) |
| [docs/releasing.md](docs/releasing.md) | リリースの手順 |
| [CHANGELOG.md](CHANGELOG.md) | 変更履歴 |
| [docs/distribution.md](docs/distribution.md) | 配布方法の検討 |

## 制限

- 描画は Chromium 系前提(他のブラウザではプレビューに警告)
- PPTX はスライドの画像を貼ったもの(編集はできない)
- プラグイン API は暫定(変わりうる)

## ライセンス

[MIT](LICENSE)
