# 04 Home Assistant and Zigbee

Home Assistant OS in its own VM on Proxmox, with the Zigbee dongle passed
through to it. The lights run on Zigbee through Zigbee2MQTT and show up in
Apple Home through the HomeKit Bridge integration.

## Layout

| Setting | Value |
|---------|-------|
| VM ID | 102 |
| Name | ha |
| OS | Home Assistant OS |
| CPU, RAM | 2 cores, 4 GB |
| Disk | 32 GB |
| Address | 192.168.1.30/24 |
| DNS | 192.168.1.20, then 192.168.1.1 |
| USB | SONOFF Dongle Lite MG21 (`10c4:ea60`) |

| Component | Version or setting |
|-----------|--------------------|
| Dongle firmware | EmberZNet 9.1.1 (Zigbee NCP), 115200 baud |
| Zigbee2MQTT | 2.14.2, adapter `ember` |
| MQTT broker | Mosquitto add-on |
| Zigbee channel | 11 |

## Creating the VM

HAOS is published as a ready disk image, so there is no installer. The image
is imported the same way as the Ubuntu cloud image in
[02](02-vms-and-ansible.md):

```bash
cd /root
URL=$(curl -s https://api.github.com/repos/home-assistant/operating-system/releases/latest \
  | grep -o 'https://[^"]*haos_ova-[^"]*\.qcow2\.xz')
wget -O haos.qcow2.xz "$URL"
unxz -f haos.qcow2.xz

qm create 102 --name ha --memory 4096 --cores 2 --cpu host \
  --machine q35 --bios ovmf \
  --efidisk0 local-lvm:0,efitype=4m,pre-enrolled-keys=0 \
  --net0 virtio,bridge=vmbr0 --scsihw virtio-scsi-pci \
  --ostype l26 --agent enabled=1 --onboot 1
qm set 102 --scsi0 local-lvm:0,import-from=/root/haos.qcow2
qm set 102 --boot order=scsi0
qm resize 102 scsi0 32G
qm set 102 --usb0 host=10c4:ea60
qm start 102
```

HAOS needs UEFI, but its kernel is not signed with Microsoft's keys, so the
EFI disk is created without pre-enrolled keys and Secure Boot stays off.

The dongle is passed through by vendor and product ID, not by port. It can be
moved to another USB port and still ends up in the VM. It sits on a short USB
2.0 extension cable, away from the server's USB 3 ports, which cause
interference on 2.4 GHz.

The VM is created by hand. The commands are kept here so it can be rebuilt
the same way.

## Static address

HAOS does not use cloud-init. The address is set from the `ha` CLI in the
Proxmox console:

```
network update enp6s18 --ipv4-method static --ipv4-address 192.168.1.30/24 \
  --ipv4-gateway 192.168.1.1 --ipv4-nameserver 192.168.1.20 --ipv4-nameserver 192.168.1.1
```

The interface is `enp6s18`, not `enp0s18`, because the q35 machine type
numbers the PCI buses differently.

Every other device on the LAN uses AdGuard only. Home Assistant has the router
as a second DNS server on purpose: the lights should keep working while
docker01 is down for an upgrade, and HA does not need any `home.arpa` names.

## Access through Traefik

Home Assistant is reachable at `https://ha.home.arpa`. It is not a container
on docker01, so the route cannot come from Docker labels. It is a file in
Traefik's file provider directory instead:

```yaml
# compose/traefik/dynamic/ha.yml
http:
  routers:
    ha:
      rule: Host(`ha.home.arpa`)
      entryPoints:
        - websecure
      service: ha
  services:
    ha:
      loadBalancer:
        servers:
          - url: http://192.168.1.30
```

Traefik runs with `--providers.file.watch=true`, so new files in
`dynamic/` are picked up without a restart.

Home Assistant answers requests from a proxy it does not trust with
`400 Bad Request`. It has to be told to accept `X-Forwarded-For` from
docker01 only.

On this version (2026.9) the HTTP settings are no longer read from
`configuration.yaml`. They were migrated to the UI under Settings > System >
Network > HTTP server, and an `http:` block in YAML is ignored, with a
warning under Repairs. The default port is 80, not 8123. I found this out
because the YAML change had no effect after a restart and the log kept
saying the HTTP integration was not set up for reverse proxies.

The working setting is under Reverse proxy in that section: X-Forwarded-For
enabled, trusted proxies `192.168.1.20`.

The phone still uses `http://192.168.1.30` in the HA app until the local CA
is trusted on it.

## Zigbee2MQTT

I chose Zigbee2MQTT over the built-in ZHA integration. It supports more
devices, and its configuration and network backup live in one place
(`/config/zigbee2mqtt`, included in HA backups).

Setup in Home Assistant:

1. Mosquitto broker add-on and the MQTT integration.
2. Zigbee2MQTT add-on from the `zigbee2mqtt/hassio-zigbee2mqtt` repository.
3. Serial port set by its stable path,
   `/dev/serial/by-id/usb-SONOFF_SONOFF_Dongle_Lite_MG21_<serial>-if00-port0`,
   with `adapter: ember`, `baudrate: 115200` and `rtscts: false`.

The network keys are generated randomly on first start and are only stored in
HA and its backups.

### Channel

The network started on channel 25 to stay away from Wi-Fi. It moved to
channel 11 before any devices joined, because KAJPLATS bulbs in Zigbee mode
were reported to only look for a network on channels 11 and 17. The router's
2.4 GHz Wi-Fi is on channel 11 (2462 MHz), which does not overlap Zigbee
channel 11 (2405 MHz).

## Lights

The lights are IKEA KAJPLATS bulbs. They ship as Matter-over-Thread devices
but also have a Zigbee mode, entered with a sequence of power cycles. After
the switch they join Zigbee2MQTT as routers and appear in Home Assistant as
normal `light` entities.

Switching takes patience: the bulb has to light up fully before each power
off, otherwise the cycle is not counted.

The VARMBLIXT lamp did not enter Zigbee mode with power cycles or Touchlink,
so it is not in use for now.

## Why not Thread

The bulbs are Matter devices, so the first attempt was Thread. I flashed the
MG21 with OpenThread RCP firmware and ran the OpenThread Border Router and
Matter Server add-ons. The bulbs paired and worked for a short time, then
became unavailable.

The OTBR log showed `radio tx timeout` and `RCP failure detected` every few
seconds once Matter traffic to the bulbs started. I ruled out the parts I
could check, one at a time:

| Suspect | Test | Result |
|---------|------|--------|
| Baud rate | RCP build at 460800 instead of 921600 | no change |
| USB power or port | extension cable, other port | no change |
| Proxmox passthrough | `dmesg` on the host | clean |
| Wi-Fi interference | router on Wi-Fi channel 11, Thread on 15 | no overlap |

The same failure with EFR32MG21 RCP firmware and IKEA Thread devices is
reported in the Nerivec/silabs-firmware-builder issue #125, without a fix. I
reflashed the dongle with Zigbee firmware and moved the bulbs to Zigbee. They
have responded instantly since.

Getting Matter back would need a different Thread radio, for example an MG24
based dongle or an Apple home hub acting as a border router.

After the switch I removed the Thread, Matter and OTBR integrations and
uninstalled the OTBR and Matter Server add-ons, so nothing unused is left
running or waiting for updates.

## Apple Home

Home Assistant stays the source of truth. The HomeKit Bridge integration
exposes selected entities to Apple Home over the LAN, so no cloud service is
involved.

There are two bridges, one for my Apple Home and one for my partner's, because
sharing a home in Apple Home needs an Apple home hub, which I do not have.
Both bridges are limited to the `light` domain in include mode. Before that,
the Zigbee2MQTT permit join switch was exposed in Apple Home as well.

Known issue: the Apple Watch shows the bulbs as "No Response" while the phone
controls them fine. Re-pairing the bridge did not help. My guess is that this
comes from having no home hub, but I have not confirmed it.

## Snapshots and backups

Before each firmware change I stopped the add-on using the dongle and took a
Proxmox snapshot of VM 102:

```bash
qm snapshot 102 pre-zigbee
qm listsnapshot 102
```

A snapshot lives on the same disk as the VM, so it only protects against bad
changes, not a failed disk. A full HA backup, downloaded off the server,
covers that case and includes the Zigbee network keys.

## Sauna

The sauna heater is a Huum UKU Local. It has a Wi-Fi radio, but the Wi-Fi
function is a paid upgrade, and until then the heater never connects to the
network. I decided not to buy it, so the sauna stays controlled from its own
panel and is not part of Home Assistant.

## Remotes

| Remote | Model | Controls | How |
|--------|-------|----------|-----|
| Elutoa STYRBAR | E2001/E2002/E2313 | `elutoa_lambid` | Zigbee bind to the group |
| Elutoa pult | BILRESA E2489 (two buttons) | `elutoa_lambid` | HA automation |
| Magamistoa pult | BILRESA E2490 (scroll wheel) | `magamistuba_lagi` | HA automation |

| Group | ID | Members |
|-------|----|---------|
| `elutoa_lambid` | 1 | Muna, Põrandalamp, Sõõrik |
| `magamistuba_lagi` | 21659 | magamistuba_lagi_1, magamistuba_lagi_2 |
| (none) | 21658 | intentionally empty |

### BILRESA in Zigbee mode

BILRESA remotes are Matter-over-Thread devices with a hidden, unofficial
Zigbee mode. To enter it: hold the pair button under the battery cover for
about 10 seconds (factory reset), move away from the bulbs, press it 4 times
(Touchlink), then 8 times (join). Permit join has to be open on the
coordinator only. Firmware updates for these remotes only come over Matter,
and IKEA could remove the Zigbee mode in a later update.

In Zigbee mode the remotes always send to fixed groups: 21658 for on, off
and brightness, and 65289 for the IKEA scene commands used to change colour.
The bindings cannot be changed. Every BILRESA remote controls whatever is in
those groups, so a lamp in group 21658 is switched by every BILRESA in the
house. Touchlink to unlock the scroll wheel's channels 2 and 3 did not work
for me, and the channel button sends nothing in Zigbee mode.

So group 21658 stays empty and the BILRESA remotes go through Home
Assistant. Each one has an automation with an MQTT trigger on
`zigbee2mqtt/<remote name>` that maps the `action` field to the right room.
The automations are in `home-assistant/automations/`. They follow IKEA's
default layout:

| Action | Scroll wheel | Two-button remote |
|--------|--------------|-------------------|
| `on` / `off` | press (toggles) | top / bottom button |
| `on_double` | double press: next colour | double press on: next colour |
| `off_double` | triple press: previous colour | double press off: previous colour |
| brightness | turn the wheel (`brightness_move_to_level`) | hold (`brightness_move_up/down`) |

Colour steps through a list of presets. The current position is kept in a
counter helper per room (`counter.elutoa_varv`, `counter.magamistoa_varv`)
because an automation does not remember anything between runs.

The trade-off: the BILRESA remotes do not work when Home Assistant or the
server is down. The STYRBAR does, because it talks to the group directly.

### STYRBAR

The STYRBAR had an old Touchlink binding to group 21658 that did not show in
the Zigbee2MQTT Bind tab. The log gave it away: its `off` events still had
`action_group: 21658`. Unbinding from Zigbee2MQTT did not clear it, so I
factory reset the remote (pair button 4 times) and bound `genBasic`,
`genOnOff` and `genLevelCtrl` to `elutoa_lambid`. It also had to be unbound
from the coordinator, because a STYRBAR only sends to one target. The
remote sleeps, so a button has to be pressed right before each bind or
unbind, otherwise the request times out.

### Lessons

- Renaming a group in Zigbee2MQTT does not change its Home Assistant entity
  ID. The group was first created as `elutoa_labid`, and the automation
  pointed at `light.elutoa_lambid`, which did not exist until I renamed the
  entity in HA.
- When a group command seems to do nothing, toggle the group from the
  Zigbee2MQTT UI with a few seconds between off and on. My first test sent
  both within a second, so the lamps changed and changed back.

## Light automations

The lights follow daylight and presence without extra sensors. Presence comes
from the iPhone through the Companion app: `person.ralf` is linked to
`device_tracker.ralf_eriks_iphone`, and `zone.home` holds the number of people
at home. The automations only check `zone.home`, so adding another person with
a phone tracker makes them work as "anyone home" without code changes.

| Automation | File | Logic |
|------------|------|-------|
| Elutuba hämaruses | `valgus-hamarus.yaml` | Sun elevation below 3 degrees, or someone arrives while it is dark: living room on, if someone is home and night mode is off. Elevation rises above 3 degrees: living room off. |
| Kõik lahkusid | `valgus-lahkumine.yaml` | Nobody home for 10 minutes: all lights off, night mode reset. |
| Öörežiim | `valgus-oorezim.yaml` | Between 22:00 and 04:00, the phone starts charging or the bedroom remote sends off: night mode on, all lights off after one minute. 02:00 is a fallback. Charger disconnected after 05:00, or 11:00: night mode off. |

Sun elevation is used instead of a sunset offset. At this latitude dusk is
short in summer and very long in winter, and in December the sun only reaches
about 7 degrees, so a fixed offset would be wrong for half the year.

Night mode is the helper `input_boolean.oorezim`, created in the UI (Settings >
Devices & services > Helpers > Toggle). It stops the dusk automation from
turning the lights back on after bedtime.

Bedtime has no sensor and no fixed time, because it varies from 22:30 to
after midnight. Two signals are used instead. An iOS Shortcuts personal
automation (Charger > Is Connected, run immediately) uses the Home Assistant
app action "Fire Event" with event `oorezim` and data `{"state": "on"}`, and a
second one for Is Disconnected sends `{"state": "off"}`. The bedroom remote's
off button also counts. Home Assistant applies the time window, so the
shortcuts need no conditions. Sleep focus was considered first, but it is not
turned on reliably.

The home screen shortcuts on the phone call the scripts in
`home-assistant/scripts/` through the Home Assistant app action "Perform
Action" (`script.elutoa_lambid`, `script.magamistoa_lambid`). Apple Home actions failed on
mobile data, because remote Apple Home needs a home hub. The HA app reaches
Home Assistant over Tailscale, and each script first checks that
`person.ralf` is home, so a tap from the office does nothing.

The arrival trigger depends on iOS reporting the zone change, which can lag
by a minute or two. Room-level presence (leaving a room) is not covered. If
that turns out to matter, the next step is a Zigbee mmWave sensor in the living
room, which also detects people sitting still, and cheap PIR sensors for the
hallway.

## Update notifications

Home Assistant shows pending updates in the UI but does not send anything to
the phone, and a security fix once waited about three weeks before I saw it.
The automation `uuendused-teavitus.yaml` checks at 18:00 and sends a
notification through the Companion app on the day an update shows up, then
every Sunday until it is installed or skipped. Tapping it opens the updates
page.

It covers Core, OS and apps such as Mosquitto and Zigbee2MQTT. The list comes
from the `hassio` integration, so a newly installed app is included
automatically. The Supervisor updates itself and is left out, and so is bulb
firmware, which Zigbee2MQTT handles.

The built-in "Update became available" trigger was not used. It fires once and
skips an entity that comes back from `unavailable`, so a missed notification
would never be repeated.

Updates are not installed automatically. I take a Proxmox backup before an OS
update and check the remotes after it.

## Still to do

- Trust the CA on the phone and switch the HA app to `https://ha.home.arpa`
