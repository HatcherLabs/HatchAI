# Security

This alpha assumes a trusted local user. Use a private state directory. Prompts, answers, memory and drafts are stored in plaintext. Keep credentials and customer records out of fixtures and logs. Avoid sharing state directories and exported journals.

Choose a trusted inference endpoint. It receives recent conversation context and may retain inputs or charge for requests. Use a provider-specific key via HATCH_MODEL_KEY. Review model output as untrusted content. Chat tools are opt-in. Time and arithmetic can run directly. File creation and local outbox entries require separate [owner review and execution](docs/tools.md). Use a private, trusted state directory with no concurrent untrusted filesystem writers. A local process with journal access can act as the owner. Model output cannot grant permissions or send replies. See [data flow and limits](docs/chat.md).

Please use the repository's private vulnerability reporting option if enabled. If unavailable, email [contact@hatcher.host](mailto:contact@hatcher.host) with **HatchAI security report** in the subject. Include the affected commit, impact and a synthetic example. Keep journal data and credentials private.
