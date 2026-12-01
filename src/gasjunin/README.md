# Gas Junín

Panel de las facturas de gas de Grupo Servicios Junín para umbrelOS.

Todos los días entra a la Oficina Virtual (`oficinavirtual.grupojunin.com.ar`) con tu cuenta,
detecta facturas nuevas, descarga el PDF de cada una y lee de ahí:

- m³ facturados en la cuota y precio del m³ (ponderado del bimestre);
- lecturas anterior y actual del medidor (real o estimada), volumen registrado, consumo
  corregido y consumo a 9300 kcal/m³;
- cargo fijo, subsidio por zona fría, impuestos, conceptos no vinculados al servicio;
- si incluye intereses por mora, si tiene tarifa social y el próximo vencimiento estimado.

El panel resalta la factura sin pagar y permite marcarla como pagada: queda como pago
provisorio y se confirma sola cuando la Oficina Virtual la muestra abonada.

## Configuración

| Variable | Uso |
|---|---|
| `USR` | E-mail de la cuenta de la Oficina Virtual (obligatoria) |
| `PWD` | Contraseña de esa cuenta (obligatoria) |
| `DESDE` | Fecha (AAAA-MM-DD) desde la que se siguen las facturas. Por defecto `2026-06-01` |
| `HORA_REVISION` | Hora local (0-23) de la revisión diaria. Por defecto `8` |
| `DIAS_AVISO_PAGO` | Días tras los que se avisa que un pago marcado a mano no aparece imputado. Por defecto `5` |
| `TZ` | Zona horaria. Por defecto `America/Argentina/Buenos_Aires` |

`PWD` es también la variable con la que los shells guardan el directorio actual, y un shell
la reemplaza por esa carpeta al arrancar. Por eso la imagen ejecuta `node` directamente
(`ENTRYPOINT`), sin pasar por el script de arranque de la imagen base. Si aun así la variable
llega con el directorio de trabajo en vez de una contraseña, la app la ignora y avisa que
faltan credenciales.

Si la revisión falla (sitio caído, credenciales incorrectas) se reintenta cada hora y el
panel muestra el error. El botón **Revisar ahora** fuerza una revisión.

## Datos

En `DATA_DIR` (`/data` en el contenedor):

- `db.json` — facturas, consumo leído de cada PDF, pagos marcados a mano e historial de revisiones;
- `pdfs/<comprobante>.pdf` — las facturas descargadas;
- `respaldos/` — copia automática de los datos anteriores cada vez que se restaura un backup (se guardan las últimas 3).

En umbrelOS esa carpeta es `~/umbrel/app-data/aostore-gasjunin/data`, y se borra si se
desinstala la app.

## Backup

Al final del panel, **Descargar backup** baja un `.zip` con `db.json` y todos los PDF, y
**Restaurar…** reemplaza los datos por los de un backup (primero verifica el archivo completo y
guarda una copia de los datos actuales en `respaldos/`). También por API:

```bash
curl -o gasjunin-backup.zip http://<umbrel>:3748/api/backup
curl -X POST --data-binary @gasjunin-backup.zip http://<umbrel>:3748/api/backup
```

Si se mejora la lectura de los PDF (`PARSER_VERSION` en `lib/sync.js`), al arrancar se vuelven a
leer todos los PDF guardados.

## Desarrollo

```bash
npm install
npm test
USR=... PWD=... DATA_DIR=./data node server.js
```

Los tests usan textos de factura anonimizados en `test/fixtures` y un cliente simulado de la
Oficina Virtual: no se conectan al sitio.
