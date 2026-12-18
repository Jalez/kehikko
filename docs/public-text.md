# Whether a text names one of your projects

What an agent posts to a public repository is public for good, and an agent that checked something on your own projects is apt to
say which. So an agent module asks before its agent posts:

```
POST <host>/host/public-text   { "target": "owner/name" | null, "fields": [{ "field": "the description", "text": "…" }] }
→   { "ok": true, "named": [{ "field": "the description", "line": 7 }] }
```

`target` is the repository on github.com the text goes to; `null` when it is not known. Nothing named means the text may be posted.
The answer says where a name is and never which: the names stay on this computer. They are the projects you added and the git
repositories in the folders beside them, up to three folders down, and the folder a project of yours is grouped in, read for that one call, never kept, logged or recorded.

- A distinctive name (with a capital, a digit, a dash, an underscore or a space) is found anywhere. A plain word, or a dictionary
  word with a capital, is found only in a path that starts outside the repository, in backticks, or as a table's whole cell (what is in brackets aside).
- Not looked for: the repository the text goes to, and projects whose GitHub repository is public. GitHub is asked only about
  projects the text names. When `gh` does not answer in 3 s, the repository's page on github.com is asked for without a login: a
  page anybody can open is public. A project neither answers about is private. A text for a private repository names nothing.
- At most 1,000,000 characters at once (413 above it); send the rest in another call. 503 when it could not be checked.
