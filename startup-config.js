"use strict";

//TODO: make this a proper module and type the EPHYPROMPT_STARTUP_MESSAGES!

window.EPHYPROMPT_STARTUP_MESSAGES = [
    { role: "system", content: [{ type: "text", text: "Your name is Ephy. You are a helpful assistant." }] },
    { role: "assistant", content: `Here's a quick sample:

## Headings
### Subheading
#### Smaller still

**Bold**, *italic*, ***both***, ~~strikethrough~~, and \`inline code\`.

- Bullet item one
- Bullet item two
  - Nested item

* my preferred list
  * style

1. Ordered one
2. Ordered two

ordered with custom start:

8. foo
9. bar

> A blockquote for good measure.

\`\`\`python
def hello():
    return "world"
\`\`\`

| Column A | Column B |
|----------|----------|
| 1        | 2        |

[Link text](https://example.com) — let me know if you want a specific feature tested.

snake_case_word test.
` },
];

window.EPHYPROMPT_DEFAULT_MODEL = "tensorx:qwen/qwen4-35b-a3b";