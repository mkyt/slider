---
params:
  title: { default: "Contents" }
---
# {{title}}

{{#each outline.sections}}
- {{tocTitle}} {data-state={{state}}}
{{/each}}
