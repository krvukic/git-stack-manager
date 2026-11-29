# Security policy

## Reporting a vulnerability

Report a vulnerability privately through [GitHub's private vulnerability
reporting](https://github.com/krvukic/git-stack-manager/security/advisories/new), and not in a
public issue. Expect an acknowledgement within a week. This project does not run a bounty programme.

## Supported versions

Only the latest release is supported. This project has no long-term support branches.

## Trust boundary

The extension runs git in the repository that you open, on your machine, under your identity. It
adds no network listener and sends no telemetry. Every git invocation passes an argument array to
`execFile` and not a command string to a shell, so no repository content reaches a shell.

Web mode does add a listener, and its boundary protects less than it appears to:

- The server binds `127.0.0.1` and accepts no token. Any process that can reach loopback on that
  port can rewrite history in the served repository. Treat an SSH port-forward of it as granting
  write access to that repository.
- The handler checks neither `Origin` nor `Host`. So a page that is open in a browser on the same
  machine can POST to it, and a request with a text body needs no preflight. Do not leave web mode
  running while browsing sites you do not trust.
- Web mode is a development and demo host. The VS Code extension is the supported way to drive a
  repository you care about.

A report about anything outside that boundary is in scope. The following three classes are worth
naming:

- Repository content reaching a shell.
- A URL escaping the served bundle directory.
- A ref or path read as a command-line option.
