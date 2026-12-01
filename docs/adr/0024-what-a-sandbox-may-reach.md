# What a Sandbox may reach

How the engine limits the network of a cloud Scan's container. Terms: `apps/elise-engine-api/GLOSSARY.md` (Sandbox, Outbound handler, Allowlist, Key source, Budget cap). The Scan path itself: `docs/adr/0006-full-worker-and-phase-budget.md`.

## The rule

**The container has no internet of its own. Every request it makes goes to the Outbound handler, which passes a short Allowlist and refuses the rest with a 403.** The Sandbox starts the container with the internet off and routes all of its HTTP and HTTPS through `Outbound` (`scan-sandbox/lib/outbound.ts`).

## Why

The agent reads a repository nobody has vetted. Text in that repository can tell the agent to send code or secrets somewhere. A container that can reach only the hosts and steps a Scan needs gives such an instruction nowhere to go.

## What passes

- **HTTPS only.** A plain HTTP request is refused.
- **Anthropic: the model calls and little else.** On `api.anthropic.com` only a fixed list of method and path pairs passes: sending a message, counting its tokens, and two reads of Claude Code's settings. Any other path on that host is refused.
- **GitHub: the read steps of git.** On `github.com` only the two requests a clone makes pass: the ref list for `git-upload-pack` and the pack itself. A push, the web site and the API are refused.

## Git reads only the Scan's own repo

A git request passes only when the repo it names is the one the Scan was set up for. The Sandbox gets that repo from the Scan when it starts, and both sides are compared as owner and name in lowercase. A request for any other repo, public or not, is refused.

Why: which repos a container asks for is itself a way to carry data out.

The clone is anonymous. The Outbound handler adds nothing to a git request, so the container never holds a Git login (private repos run on a Runner, ADR 0010).

## A model call may not reach the network from Anthropic's side

A model call is refused when it asks Anthropic to fetch a URL or run code on the caller's behalf. That covers a remote MCP server in the request, and any tool that Anthropic runs itself. A tool passes when it is the agent's own (no type, or `custom`) or one Anthropic defines that the agent runs inside the container.

Why: such a feature makes Anthropic reach the network for the agent, past the Allowlist. The Allowlist would then limit nothing.

A beta that switches on one of those features is dropped from the `anthropic-beta` header, and the call goes on without it. The other betas pass.

A body that is not a messages call is refused. The handler must read the model and the tools of a call before it lets it go.

## Which key a model call uses

The Anthropic key stays in the Worker. The container holds a placeholder, and the Outbound handler sets the real key on each Anthropic request it passes.

The key is the platform's, unless the Account brought its own. An Account's own key reaches the handler still sealed and is opened per call. A key that will not open is never replaced by the platform's: the call is refused. ADR 0018 says how the key is sealed and why there is no fallback.

## What would change it

A new host, a new path on an allowed host, or a server-side tool is a new decision. It needs its own review of what it lets the agent send out, and does not follow from this one.
