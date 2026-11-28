::slide{layout=section toc="再利用"}

# include・コンポーネント・目次

---

# ファイル分割(`::include`)

このセクションは `sections/reuse.md` に書かれ、デッキから `::include{src=sections/reuse.md}` で取り込まれています。

- include 先は `---` を含んでよく、複数スライドに展開されます
- 相対パスは include 先のファイル基準(画像も)
- 警告の位置は include 先のファイルと行を指します

---

# コンポーネント

`components/quote.md` は Markdown で書いたロジックレスなテンプレートです。

:::quote{by="Alan Kay"}
The best way to predict the future is to invent it.
:::

目次スライドは frontmatter の `insert:` ルールが組み込みの `::agenda` を各セクションの前に挿入したものです。 {.caption}
