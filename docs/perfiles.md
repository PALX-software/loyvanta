# Perfiles de Loyvanta: socio, locatario y plaza

Definición oficial de quién es quién. Los textos que ve la gente salen de `web/app/lib/profiles.ts`
(página pública y accesos) y de `server/knowledge/perfiles.md` (Asistente); si cambia algo aquí,
cambia también ahí.

## En una frase

| Perfil | Quién es | Qué busca | ¿Paga? |
|---|---|---|---|
| **Socio** | La persona que compra en la plaza | Sumar puntos y cambiarlos por recompensas | No, nunca |
| **Locatario** | El negocio que tiene un local en la plaza | Que sus clientes regresen y medirlo | Sí: Plan Básico o Plan Pro, por local |
| **Plaza** | La administración de la plaza comercial | Saber qué locales atraen más visitas | Sí: Plan Plaza |

El equipo de Loyvanta opera la plataforma con una cuenta aparte (superadministración). No es un
cuarto perfil de cliente y no aparece en la página pública.

## Cómo se relacionan

```
Loyvanta
└── Plaza                 cada plaza está aislada de las demás
    ├── Administración    una o varias cuentas
    ├── Locatarios        hasta una cuenta por local
    └── Socios            una cuenta por persona en cada plaza
```

- Un local pertenece a una sola plaza y tiene, como máximo, una cuenta de locatario.
- Un socio pertenece a la plaza donde se registró. El mismo correo puede tener otra cuenta en otra
  plaza, con otro saldo.
- Los puntos valen solo dentro de su plaza.

## Cuentas y acceso

| Perfil | Entra en | Quién crea la cuenta |
|---|---|---|
| Socio | App móvil o `/miembro` | La propia persona, en la app móvil |
| Locatario | `/comercio` | La plaza o el equipo de Loyvanta, con contraseña temporal |
| Plaza | `/admin` | El equipo de Loyvanta, con contraseña temporal |
| Equipo de Loyvanta | `/superadmin` | Por línea de comandos, con segundo factor obligatorio |

## Qué puede hacer cada quien

| Acción | Socio | Locatario | Plaza | Equipo de Loyvanta |
|---|---|---|---|---|
| Ver su saldo, nivel, movimientos y cupones | Sí | No | No | No |
| Canjear puntos por recompensas | Sí | No | No | No |
| Sumar puntos por visita (check-in en la app) | Sí, si el local tiene coordenadas | No | No | No |
| Registrar una compra con el código del socio | No | Sí, en su local | No | No |
| Publicar promociones | No | Sí, de su local | No | No |
| Editar logotipo, lema y servicios del local | No | Sí, del suyo | No | No |
| Dar de alta locatarios | No | No | Sí | Sí |
| Definir cuántos puntos da cada local | No | No | Sí | No |
| Activar o desactivar un local | No | No | Sí | Sí |
| Ver métricas | No | Solo de su local | De toda la plaza | Solo conteos |
| Revisar alertas de compras atípicas | No | No | Sí | No |
| Crear, suspender y reactivar plazas | No | No | No | Sí |

## Qué ve cada quien de un socio

- **Locatario:** al registrar una compra, el nombre, el código, el nivel y el saldo de ese socio.
  En sus métricas, solo totales.
- **Plaza:** totales. En las alertas de compras atípicas, el código del socio y el detalle de la compra, sin nombre ni correo.
- **Equipo de Loyvanta:** solo cuántos socios hay. El riesgo de acceso indirecto está en
  [adr-multitenant.md](adr-multitenant.md).

## Quién paga

Los socios no pagan nada. Loyvanta Elite es el nombre de los planes de locatarios (Básico y Pro, por
local) y plazas (Plan Plaza). Los precios vigentes están en
`web/app/components/landing/Pricing.tsx`. Hoy se contratan por cotización: no existe cobro
automático.

## Cómo nombrarlos

| Usa | Para | Evita |
|---|---|---|
| Socio | Quien acumula puntos | Miembro, usuario |
| Locatario | El negocio y su cuenta | Comercio, retailer |
| Local | El espacio del locatario en la plaza | Tienda |
| Plaza | La plaza comercial y su administración | Centro comercial, mall |
| Cliente | Solo cuando el locatario habla de quienes le compran | Como sinónimo de socio |

Las rutas `/miembro` y `/comercio`, y los nombres internos del código (`User`, `Retailer`, `Store`),
se conservan para no romper enlaces ni datos.

## Lo que todavía falta

- **Alta de recompensas.** Ningún portal permite crear las recompensas del catálogo (`Coupon`); hoy
  solo las crean los datos de prueba.
- **Promociones de los locatarios.** Se publican, pero los socios todavía no las ven ni las canjean.
- **Check-in en locales nuevos.** Ningún portal captura las coordenadas del local, así que en los locales
  dados de alta desde los portales no se puede hacer check-in.
- **Registro de socios en la web.** `/miembro` solo permite entrar; la cuenta se crea en la app móvil.
- **Cobro a locatarios y plazas.** No existe; se contrata por cotización.
