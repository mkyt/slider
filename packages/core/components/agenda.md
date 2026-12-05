---
params:
  title: { default: "Contents" }
  depth: { default: "0" }
---
# {{title}}

{{#each outline.sections}}
- {{tocTitle}} {data-state={{state}} data-level={{level}} data-depth={{depth}}}
{{/each}}
