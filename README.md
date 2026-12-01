# homelab

[![CI](https://github.com/ralferik/homelab/actions/workflows/ci.yml/badge.svg)](https://github.com/ralferik/homelab/actions/workflows/ci.yml)

Configuration and notes for my home server. It runs Proxmox VE on a small HP
desktop and hosts DNS, smart home and monitoring services for my home network.

I manage it the way I would manage a server at work: changes go through Git,
setup is automated with Ansible where possible, and each stage is written up
in `docs/`.

## Architecture

```mermaid
flowchart LR
    subgraph LAN["LAN 192.168.1.0/24"]
        router["Router<br/>192.168.1.1"]
        ws["Workstation"]
        phone["iPhone<br/>Apple Home"]
        subgraph pve["Proxmox VE (pve.home.arpa, 192.168.1.10)"]
            ts["Tailscale subnet router<br/>LXC, 192.168.1.11"]
            subgraph docker["docker01, 192.168.1.20"]
                traefik["Traefik :443"]
                adguard["AdGuard Home :53"]
                prom["Prometheus"]
                grafana["Grafana"]
                convertx["ConvertX"]
                metube["MeTube"]
                mealie["Mealie"]
                sparky["SparkyFitness"]
                start["Start page"]
            end
            subgraph haos["Home Assistant OS, 192.168.1.30"]
                z2m["Zigbee2MQTT"]
                mqtt["Mosquitto"]
                homekit["HomeKit Bridge"]
            end
        end
    end
    ws -- "SSH, HTTPS :8006" --> pve
    laptop["Laptop, away from home"] -- "Tailscale (WireGuard)" --> ts
    ts -- "routes to LAN" --> traefik
    ws -- "*.home.arpa" --> traefik
    traefik -- "web UI" --> adguard
    traefik -- "ha.home.arpa" --> haos
    traefik --> grafana
    traefik --> convertx
    traefik --> metube
    traefik --> mealie
    traefik --> sparky
    traefik --> start
    grafana -. "queries" .- prom
    ws -- "DNS :53" --> adguard
    router --- pve
    dongle["Zigbee USB dongle"] -. passthrough .-> z2m
    z2m --> mqtt
    lamps["IKEA bulbs"] -. Zigbee .- dongle
    phone -- "HomeKit" --> homekit
    usbdisk[("USB NVMe backup disk")]
    pve -. "vzdump, nightly" .-> usbdisk
```

## Hardware

| Component | Model |
|-----------|-------|
| Host | HP EliteDesk 705 G4 35W |
| CPU | AMD PRO A10-9700E (4 cores) |
| RAM | 16 GB |
| Storage | Samsung 512 GB NVMe SSD (system and guests) |
| Backup disk | Samsung PM981a 512 GB NVMe in a USB 3 enclosure (RTL9210B) |
| Network | 1 GbE |
| Zigbee | SONOFF Dongle Lite MG21 (EmberZNet firmware) |

## Status

| Area | Tooling | State |
|------|---------|-------|
| Hypervisor | Proxmox VE 9 | done |
| Remote access | OpenSSH, key-only | done |
| VPN | Tailscale subnet router, split DNS | done |
| Configuration management | Ansible | in progress |
| Containers | Docker Engine, Compose | done |
| DNS and ad blocking | AdGuard Home | done |
| Reverse proxy | Traefik, HTTPS with a local CA | done |
| Monitoring | Prometheus, Node Exporter, Grafana | done |
| Smart home | Home Assistant, Zigbee2MQTT | in progress (lights done) |
| CI | GitHub Actions: yamllint, ansible-lint, pytest, gitleaks | done |
| Backups | vzdump to a USB disk, nightly, restore tested | done (no offsite copy yet) |
| File converter | ConvertX (pandoc, LibreOffice, ImageMagick, ffmpeg) | done |
| Media downloader | MeTube (yt-dlp, ffmpeg) | done |
| Recipes and meal plans | Mealie | done |
| Food and fitness tracking | SparkyFitness | done |
| Start page | Static page on nginx, links and goals from YAML | done |

## Layout

```
docs/      build notes, one file per stage
ansible/   inventory and playbooks
compose/   Docker Compose stacks
tailscale/ Tailscale access policy
tools/     small scripts I wrote, with tests
.github/   CI workflow
```

## Docs

1. [Proxmox host: install, updates, SSH](docs/01-proxmox-host.md)
2. [VM template, Docker host and Ansible](docs/02-vms-and-ansible.md)
3. [DNS and reverse proxy](docs/03-dns-and-reverse-proxy.md)
4. [Home Assistant and Zigbee](docs/04-home-assistant-and-zigbee.md)
5. [Monitoring](docs/05-monitoring.md)
6. [Remote access](docs/06-remote-access.md)
7. [CI](docs/07-ci.md)
8. [Backups](docs/08-backups.md)
9. [File converter and downloader](docs/09-file-converter.md)
10. [Recipes, meal plans and food tracking](docs/10-food-and-fitness.md)
11. [Start page](docs/11-start-page.md)

## Decisions

**Proxmox instead of Ubuntu on bare metal.** VMs can be snapshotted before
risky changes and rebuilt from scratch, and the Zigbee dongle can be passed
through to the one VM that needs it.

**ext4 with LVM-thin instead of ZFS.** There is only one disk, so ZFS would not
add redundancy, and its ARC cache would take memory the VMs need.

**`home.arpa` as the local domain.** RFC 8375 reserves it for home networks.
`.local` is used by mDNS and causes name resolution conflicts.

**Traefik instead of Nginx Proxy Manager.** Routes are Docker labels in the
compose files, so they are in Git and deployed by Ansible. Nginx Proxy Manager
keeps its configuration in a database that is edited through a web interface.

**A local CA for HTTPS.** Public CAs do not issue certificates for
`home.arpa`. A CA made with `mkcert` costs nothing and keeps everything on the
LAN. The trade-off is installing the root certificate on each device.

**Home Assistant OS in a VM.** The container version of Home Assistant has no
add-ons and no built-in backups. A VM can be snapshotted before upgrades, and
the Zigbee dongle is passed through to it alone.

**Zigbee instead of Thread for the lights.** The bulbs support both. Thread
with the MG21 as a radio kept failing with transmit timeouts, a known problem
with this chip and IKEA devices, so the dongle runs Zigbee firmware. Details
are in [04](docs/04-home-assistant-and-zigbee.md).

**Zigbee2MQTT instead of ZHA.** Wider device support, and the Zigbee network
is separate from Home Assistant behind MQTT.

**A fallback DNS server for Home Assistant only.** The lights should not stop
working while docker01 is being upgraded.

**IPv6 turned off on the LAN.** The ISP router advertises itself as the IPv6
DNS server and cannot be told otherwise, so clients bypassed AdGuard. With a
public IPv4 address and nothing exposed to the internet, IPv6 was not adding
anything.

**Node Exporter as a system package.** It should see the host directly, and
the Proxmox host does not run Docker.

**Grafana dashboards provisioned from Git.** The data source and dashboard are
files loaded on startup, so a rebuilt VM gets the same dashboard without any
clicking. Dashboards are read-only in the UI for the same reason.

**Tailscale instead of port forwarding.** No port on the router is open to the
internet. Access depends on my identity and device key, and the subnet router
means the hosts on the LAN need no VPN software. It runs in its own small
container so it keeps working when docker01 is down.

**SSH settings in a drop-in file.** `/etc/ssh/sshd_config.d/10-hardening.conf`
is not overwritten by package upgrades and is easy to manage with Ansible.

**Backups with vzdump to a USB disk, not Proxmox Backup Server.** Three small
guests do not need a separate backup server. vzdump writes compressed archives
to a plain directory that any Linux machine can read. The cost is that every
run reads the full guest disks, where PBS would read only the changed blocks.

**ext4 on the backup disk.** Same reasoning as for the system disk: a single
disk gives ZFS no redundancy, and a ZFS pool on USB is suspended when the
connection drops.

**ConvertX for file conversion.** It wraps pandoc, LibreOffice, ImageMagick
and ffmpeg in one web interface, so files I convert stay on the LAN. The image
is large, so the container has a memory limit and deletes files after a day.

**Two existing apps instead of my own food tracker.** Mealie handles recipes,
meal plans and shopping lists, and SparkyFitness handles the food diary. They
run on docker01 next to the other stacks, so they share its proxy,
certificate and backups instead of needing a new container.

**My own start page instead of Homepage or Glance.** I wanted a goals board
next to the links, which neither has. The page is three static files and two
YAML files served by nginx, so there is no backend to update or secure.

## Security

- No ports are forwarded from the internet. Remote access is through
  Tailscale, limited by an access policy to the ports I use.
- SSH accepts public keys only. Root can log in with a key but not a password.
- Secrets are kept out of the repository (Ansible Vault or ignored `.env` files).
- TLS keys live outside the repository and are copied to the server by Ansible.
- Zigbee network keys stay in Home Assistant and its backups.
- Only private LAN addresses are published here.
- Every push is scanned for secrets with gitleaks, across the full Git history.

## License

MIT
