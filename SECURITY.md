# Security

This alpha assumes a trusted local user. Use a private state directory. Prompts, answers, memory and drafts are stored in plaintext. Keep credentials and customer records out of fixtures and logs. Avoid sharing state directories and exported journals.

Choose a trusted inference endpoint. It receives recent conversation context and may retain inputs or charge for requests. Use a provider-specific key via HATCH_MODEL_KEY. Review model output as untrusted content. Chat tools are opt-in and limited to time and arithmetic. Model output cannot grant permissions or send replies. See [data flow and limits](docs/chat.md).

Please use the repository's private vulnerability reporting option if enabled. If unavailable, request a private reporting channel from the maintainers without disclosing details in a public issue.
