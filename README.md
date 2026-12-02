# AO Store

Community app store for [umbrelOS](https://umbrel.com).

## Install

1. In umbrelOS, open the **App Store**.
2. Click the **⋯** button in the top right and choose **Community App Stores**.
3. Paste `https://github.com/angelovati/aostore` and click **Add**.

## Apps

| App | Description |
|---|---|
| [F1 Replay Timing](aostore-f1replaytiming) | Watch Formula 1 sessions with real timing data, live or as replays |
| [Gas Junín](aostore-gasjunin) | Daily check of your Grupo Servicios Junín gas bills, with consumption, price per m³ and pending payments |
| [Gastos de Educación](aostore-educacion) | Log of school receipts and invoices with attached files, automatic invoice-to-payment matching and per-child view |
| [Gas vs Luz](aostore-gasvsluz) | Compares month by month the gas and electricity used and paid, from Gas Junín and Luz EDENSA |
| [Ingresos](aostore-ingresos) | Track your income in pesos and dollars against inflation (CPI), the CER and the dollar |
| [Luz EDENSA](aostore-luzedensa) | Daily check of your EDENSA electricity bills, with consumption in kWh, price per kWh and pending payments |
| [FamilySync](aostore-familysync) | Family calendar for medical appointments, payments, vaccines and car maintenance |
| [Compras del Hogar](aostore-compras) | Compares supermarket prices and stock in Argentina and tells you where to buy each product |
| [microsocks](aostore-microsocks) | Lightweight SOCKS5 proxy on port 1080 for the devices on your local network |
| [NetAlertX](aostore-netalertx) | Find out who is on your network and get alerted about new devices |
| [OpenSpeedTest](aostore-openspeedtest) | Measure the network speed between your devices and your Umbrel |
| [SmokePing](aostore-smokeping) | Keep track of your network latency |
| [WaBridge](aostore-wabridge) | WhatsApp Web client with an MCP server so Claude can read, send and react to your messages |

## Adding an app

Each app lives in its own folder named `aostore-<app>` containing:

- `umbrel-app.yml` — app manifest (the `id` must match the folder name)
- `docker-compose.yml` — services; the `app_proxy` service points at the main container
  (`APP_HOST: aostore-<app>_<service>_1`) and its internal port
- `data/` — persistent data, mounted via `${APP_DATA_DIR}`

Pin images by version and digest, and pick a `port` that no other umbrelOS app uses.

## App source code

Apps built in this repo keep their source under `src/<app>`. The
`Compras image`, `FamilySync image`, `Gas Junin image`, `Gas vs Luz image`, `Gastos de Educación image`, `Ingresos image`, `Luz EDENSA image`, `microsocks image` and `WaBridge image` workflows test
`src/compras`, `src/educacion`, `src/familysync`, `src/gasjunin`, `src/gasvsluz`, `src/ingresos`, `src/luzedensa`, `src/microsocks` and `src/wabridge` and publish `ghcr.io/angelovati/aostore-<app>` for amd64 and
arm64 on every push to the default branch.
After the first publish, make the package public in GitHub and pin its digest in
`aostore-<app>/docker-compose.yml`.
