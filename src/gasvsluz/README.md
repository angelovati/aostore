# Gas vs Luz

Compara mes a mes el gas y la electricidad del hogar, con los datos de las apps
[Gas Junín](../gasjunin) y [Luz EDENSA](../luzedensa). La pregunta que responde: ¿lo que no se
gasta en gas para calefaccionar en verano se paga de luz para refrigerar, y al revés en invierno?

## Cómo arma los meses

- Cada lectura de medidor cubre un tramo de días: el gas, unos dos meses; la luz, uno. El consumo
  y lo que se pagó por él se reparten en los meses que cubre, en proporción a los días.
- Gas: se usan los m³ a 9300 kcal/m³ y la suma de las dos cuotas mensuales del bimestre. Si
  todavía falta la segunda cuota, el importe se estima como el doble de la primera.
  1 m³ = 9300 kcal = 10,816 kWh, para sumar y comparar con la luz.
- Los m³ de bimestres anteriores salen del historial que trae la factura de gas, sin importe.
- Un mes es comparable cuando las lecturas de los dos medidores lo cubren completo. Los
  gráficos de plata usan solo esos meses.

## Gráficos

- **¿Se compensan?**: lo que cada energía suma por encima de su mes más bajo, en plata o en kWh.
  Si cuando sube el gas baja la luz (y al revés), una energía reemplaza a la otra según la época.
- **Gasto por mes** (apilado) y **cómo se reparte la plata** (% gas y % luz).
- **Energía del hogar, en kWh**: gas en kWh equivalentes más luz.
- **Consumo en sus unidades**: m³ de gas y kWh de luz, con todo el historial disponible.
- **¿Cuál energía sale más cara?**: pesos por kWh de cada una.

La plata se puede ver de tres formas:

- **Total facturado**: lo que dice cada factura.
- **Solo energía**: el consumo menos los subsidios, sin cargos fijos ni impuestos.
- **A precios de hoy**: el consumo de cada mes multiplicado por la tarifa más reciente. Así se
  separa el cambio de consumo de los aumentos de tarifa.

## Configuración

No hace falta configurar nada en umbrelOS. La app lee `GET /api/estado` de las otras dos apps por la
red interna de Umbrel:

| Variable | Uso |
|---|---|
| `GAS_URL` | Dirección de la app Gas Junín. Por defecto `http://aostore-gasjunin_web_1:3000` |
| `LUZ_URL` | Dirección de la app Luz EDENSA. Por defecto `http://aostore-luzedensa_web_1:3000` |
| `TZ` | Zona horaria. Por defecto `America/Argentina/Buenos_Aires` |

Lee las dos apps al abrir el panel (si pasaron más de 10 minutos), cada hora y con el botón
**Actualizar**. Guarda la última lectura buena de cada una en `DATA_DIR/fuentes.json`: si una
de las apps está apagada, sigue mostrando sus últimos datos y avisa.

## Desarrollo

```bash
npm install
npm test
GAS_URL=http://localhost:3744 LUZ_URL=http://localhost:3745 DATA_DIR=./data node server.js
```
