# Security

If you find a security problem in Kehikot, the host, the protocol or any
module, please report it privately: open the repository's **Security** tab
and choose **Report a vulnerability**. Please don't open a public issue.

Include what you found, how to reproduce it, and what it could let someone
do. You'll get an answer as soon as possible.

Kehikot runs locally and modules run with the permissions of the person using
the app, so problems worth reporting include: a module or web page reaching
what it was not granted, data written outside a project's `.kehikot/` folder,
anything that lets a pull request, a list entry or a release reach other
people's machines without the maintainer, and anything touching the update
signing.

## The launch secret

Kehikot answers only programs and pages it started itself. Each host keeps a
launch secret in `~/Library/Application Support/Kehikot/launch/<port>` (or
`$XDG_DATA_HOME/kehikot/launch/<port>`). Only your account can read that file,
and only your account can open its folder. The secret stays the same across
restarts, so modules that keep running through a restart keep working.
**Deleting the file rotates the secret**: the next start makes a new one, and
anything holding the old one must be started again. The window opens the page
with a code derived from the secret, never the secret itself. A host run from a
terminal prints that address when it starts. A host never writes the secret to
a log.

Holding callers to the secret is switched by `KEHIKOT_LAUNCH_REQUIRE`
(`docs/launch-secret.md`). Until it is on, the host keeps and hands out the
secret but refuses nobody for lacking it, and logs each kind of request it
would have refused.
