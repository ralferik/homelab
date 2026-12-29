# 11 Start page

With ten web interfaces on the LAN I kept forgetting addresses and searching
for them in browser history. `https://start.home.arpa` is now the home page in
my browsers. It has links to every service, a search box, and a board with
what I am working on, what comes next and what is done.

## Choice

I looked at Homepage and Glance first. Both read links from YAML and look
good, but neither has a place for goals or a to-do board, and Homepage's
service widgets would need API keys for most of my services.

The page I wrote instead is small:

| File | Purpose |
|------|---------|
| [`site/index.html`](../compose/start/site/index.html) | Layout |
| [`site/style.css`](../compose/start/site/style.css) | Styles, light and dark |
| [`site/app.js`](../compose/start/site/app.js) | Reads the YAML files and renders the page |
| [`site/links.yml`](../compose/start/site/links.yml) | Link groups |
| [`site/goals.yml`](../compose/start/site/goals.yml) | Goals board |
| `site/vendor/js-yaml.min.js` | YAML parser, js-yaml 4.1.0 (MIT) |

There is no backend and no build step. nginx serves the files and the browser
does the rest. The content lives in two YAML files in Git, the same as the
rest of the configuration, and yamllint checks them in CI.

## Deployment

| Item | Value |
|------|-------|
| Stack | [`compose/start/compose.yml`](../compose/start/compose.yml) |
| Image | `nginx:1.28-alpine` |
| URL | `https://start.home.arpa`, through Traefik |
| Memory limit | 64 MB |

The container runs with a read-only root file system. The site and the nginx
config are mounted read-only, and nginx writes only to tmpfs mounts for its
cache and PID file.

`nginx.conf` sends `Cache-Control: no-cache` for every file. The browser still
keeps a copy but checks the ETag on each load, so a deploy shows up on the
next refresh.

`start.home.arpa` was added to the `mkcert` command in
[03](03-dns-and-reverse-proxy.md). DNS needed no change because of the
`*.home.arpa` rewrite.

```bash
ansible-playbook playbooks/stacks.yml
ansible docker -b -m command -a "docker restart traefik"
```

## Updating links and goals

Edit `links.yml` or `goals.yml`, open a pull request, merge, and run
`stacks.yml`. The copy task replaces the files in `/opt/stacks/start/site`
and nginx serves them immediately, without a restart.

Each goal has a `status` (`doing`, `next`, `later` or `done`), an optional
`area` and `note`, and an optional list of steps:

```yaml
- title: NAS
  area: homelab
  status: next
  note: 2.5" SATA SSD inside, a folder per user.
  steps:
    - "[x] Choose the SSD"
    - "[ ] Samba share"
```

Steps marked `[x]` fill the progress bar. Finished goals get a `done` date and
move to the list under the board, newest first.

## Status dots

Links with `check: true` get a dot that is green when the service answers and
red when it does not. The page requests the address with `fetch` in `no-cors`
mode every minute while the tab is visible. The response is opaque, so the
page cannot read the status code, but the request only succeeds if DNS, TLS
and the HTTP connection worked. That is enough to notice a stopped container
or an expired certificate.

This works because the browser trusts the mkcert CA. On a device without the
CA every dot is red. Proper uptime alerts belong in Grafana; the dots are only
a quick look.

## Keys

| Key | Action |
|-----|--------|
| `/` | Focus the search box |
| Enter | Open the first matching link, or search the web if nothing matches |
| Esc | Clear the search |
| Letter | Open the link with that `key` in `links.yml` |

Letter shortcuts only work while the search box is not focused, so typing a
search never opens a link by accident.

## Browser setup

Set `https://start.home.arpa` as the home page and the new tab page. Chrome
and Edge allow a custom URL for startup and the home button; a custom new tab
page needs an extension. Safari on the Mac supports it directly under
Settings > General.
