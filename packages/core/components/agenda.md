---
params:
  title: { default: "Contents" }
---
# {{title}}

{{#each outline.sections}}
- {{tocTitle}} {data-state={{state}} data-level={{level}}}
{{/each}}
