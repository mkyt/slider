---
theme: minimal
title: slider デモ
author: slider
date: 2026-11-28
size: 16:9
math:
  macros: { "\\R": "\\mathbb{R}" }
# 各セクションの前に目次を自動挿入する(組み込みの agenda コンポーネント)
insert:
  - before: { layout: section }
    slide: { layout: agenda }
    body: "::agenda"
---

::slide{layout=title}

# {{title}}

## Markdown で書いて、Chromium で描いて、PDF と PNG に書き出す

---

::slide{layout=section toc="書き方"}

# 本文・数式・自動縮小

---

# レイアウト省略時は content

本文はテーマの `body` スタイルで描画されます。:accent[文字スタイル] や :mark[マーカー] は名前で参照します。

段落スタイルは段落末尾に書きます。 {.lead}

- 構造は本体、見た目はテーマ
- 欠けていても壊れない(警告とフォールバック)
- 描画パスは 1 本

::notes[発表者ノートはここに書く。描画されない。]

---

# 数式(KaTeX)

インライン数式 $e^{i\pi} + 1 = 0$ と、ディスプレイ数式:

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi},
\qquad
f : \R^n \to \R,\quad \nabla f(x) = \left(\frac{\partial f}{\partial x_1}, \dots, \frac{\partial f}{\partial x_n}\right)
$$

ベイズの定理 $P(A \mid B) = \dfrac{P(B \mid A)\,P(A)}{P(B)}$ も本文中に書けます。

---

# はみ出す本文は自動で縮小される(fit)

日本語の組版はブラウザ標準の範囲で行います。`word-break: auto-phrase` によって文節の途中で改行されにくくなり、見出しは `text-wrap: balance` で行の長さが揃います。

- 一つ目の項目。スライドの本文がスロットに収まらないとき、renderer はスケール変数を二分探索します
- 二つ目の項目。スケールは 0.05 刻みに量子化され、計測誤差によるちらつきを防ぎます
- 三つ目の項目。下限(`min-scale`)でも収まらなければ警告を出します
- 四つ目の項目。`fit-group` を指定したスロットは、デッキ内で同じスケールに揃えられます
  - ネストした項目もまとめて縮小されます
  - em 単位で指定した余白も一緒に縮みます
- 五つ目の項目。計測は `visibility: hidden` でレイアウトされた全スライドに対して行います
- 六つ目の項目。fit の結果は `fit-report.json` に書き出されます

最後の段落。ここまでが 1 枚のスライドに収まっていれば fit が効いています。 {.lead}

---

::slide{layout=section toc="レイアウトと拡張"}

# レイアウトとプラグイン

---

::slide{layout=two-col ratio=1:1}

# 画像と 2 段組

:::left
左の段は既定スロット。`:::right` で右の段を指定します。

- 画像はデッキからの相対パス
- `img.decode()` を待ってから fit
- PDF ではベクタのまま埋め込まれます
:::

:::right
![パイプライン](assets/pipeline.svg)
:::

---

::slide{layout=two-col ratio=2:1 color-accent="#e11d48"}

# スライド単位のトークン上書き

:::left
このスライドだけ `color-accent` を上書きしています。:accent[強調色] が変わります。

比率は `ratio=2:1`。12 列グリッドを 8 列と 4 列に分けます。
:::

:::right
$$
\sum_{k=1}^{n} k = \frac{n(n+1)}{2}
$$
:::

---

# コードハイライト(Shiki)

Shiki の css-variables テーマで、色はテーマのトークンから決まります。

```ts
import { definePlugin } from "@slider/core";

export default definePlugin({
  name: "shout",
  directives: { shout: { kind: "container" } },
  transform: {
    // プラグインが持つディレクティブを hast に変換する
    directive: async (node, ctx) => h("div.shout", await ctx.toHast(node.children)),
  },
});
```

---

# 段階表示(steps)

:::steps
- `:::steps` の中のリスト項目は 1 つずつ現れます
- → / Space で次の step、← で戻ります
- 未到達の step も場所は確保される(fit は変わらない)
:::

:::step
`:::step{at=n}` は任意のブロックを n 番目に出します。`p` で発表者ツールが開きます。 {.lead}
:::

:::notes
発表者ノート。発表者ツール(`p`)に表示される。

- 現在の step と次の位置もプレビューされる
- タイマーはクリックで一時停止、`r` でリセット
:::

---

# 図(diagram)

:::diagram{type=process steps}
- 書く
  Markdown + ディレクティブ
- 描く
  Chromium で描画・fit
- 書き出す
  HTML / PDF / PNG / PPTX
:::

箇条書きの 1 行目がラベル、続く行が本文。`steps` でノードが順に現れ、矢印はノードと一緒に出ます。 {.caption}

---

::slide{layout=two-col ratio=1:1}

# カードとマトリクス

:::diagram{type=cards cols=2}
- 構造
  本体が決める
- 見た目
  テーマが決める
- 警告
  欠けても壊れない
- 拡張
  プラグインで
:::

::::right
:::diagram{type=matrix x="効果 →" y="手間 →"}
- 後回し
- 計画して
- 片手間で
- 今すぐ
:::
::::
---

::slide{layout=two-col ratio=1:1}

# 循環と階層

:::diagram{type=cycle steps}
- 計画
- 実行
- 評価
- 改善
:::

::::right
:::diagram{type=hierarchy}
- slider
  - core
    - compile
    - theme
  - renderer
  - plugins
    - math
    - diagram
:::
::::
---

::slide{layout=two-col ratio=1:1}

# Mermaid

```mermaid
flowchart TD
  md[Markdown] --> core --> html[HTML + CSS] --> renderer
  renderer --> pdf[PDF] & png[PNG] & pptx[PPTX]
```

::::right
```mermaid
sequenceDiagram
  エディタ->>dev サーバ: 保存
  dev サーバ-->>プレビュー: build イベント
  プレビュー->>プレビュー: 二重バッファで差し替え
```
::::

---

::include{src=sections/reuse.md}
