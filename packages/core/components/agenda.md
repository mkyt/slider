---
params:
  title: { default: "目次" }
---
# {{title}}

{{#each outline.sections}}
- {{tocTitle}} {data-state={{state}}}
{{/each}}
