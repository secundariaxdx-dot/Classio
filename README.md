# Classio · gestor de clases particulares

Aplicación web (PWA) personal para organizar las clases particulares: calendario semanal, alumnos, cobros e ingresos. Funciona en el móvil y en el ordenador, se sincroniza sola entre ambos y sigue funcionando sin conexión.

- **Frontend:** React + TypeScript + Vite, publicado en **GitHub Pages**.
- **Datos, inicio de sesión y sincronización:** **Supabase** (Postgres + Auth + Realtime), con Row Level Security.
- **Sin conexión:** los datos se guardan también en el dispositivo (IndexedDB). Los cambios hechos sin internet quedan en cola y se envían solos al recuperar la conexión.

---

## Índice

1. [Qué hace la aplicación](#1-qué-hace-la-aplicación)
2. [Configurar Supabase (paso a paso)](#2-configurar-supabase-paso-a-paso)
3. [Publicar en GitHub Pages (paso a paso)](#3-publicar-en-github-pages-paso-a-paso)
4. [Instalar la app en el iPhone, Android y el ordenador](#4-instalar-la-app)
5. [Actualizar la aplicación](#5-actualizar-la-aplicación)
6. [Desarrollo en local](#6-desarrollo-en-local)
7. [Cómo funciona por dentro](#7-cómo-funciona-por-dentro)

---

## 1. Qué hace la aplicación

**Semana** (pantalla principal)
- Calendario semanal real (lunes a domingo, por horas) con cada clase como un bloque: alumno, hora y precio.
- Colores por estado: programada, reprogramada, realizada pendiente de cobro, cobro parcial, cobrada y cancelada (tachada).
- Flechas para cambiar de semana (en el móvil también deslizando), botón **Hoy** e indicadores: clases programadas, realizadas y dinero por cobrar.
- Pulsa un hueco vacío para crear una clase a esa hora, o pulsa una clase para verla y marcarla como **Realizada**, **Cancelar** o **Cambiar fecha**.
- En el móvil, pulsa un día para ampliar su columna.

**Alumnos**
- Ficha con nombre, asignaturas, precio y duración habituales, color, notas y clases fijas semanales.
- Historial de clases, pagos, importe pendiente y saldo a favor.
- Los alumnos con clases realizadas o pagos se **archivan** en lugar de borrarse, para no perder ingresos.

**Ingresos**
- Selector de mes con lo **recibido** (por fecha de pago) y lo **generado** (clases realizadas ese mes), además del total pendiente.
- Lista de **pendientes de cobro** agrupada por alumno y ordenada de la clase más antigua a la más reciente. Marca las clases y pulsa *Registrar pago*.
- Ingresos por alumno, historial de pagos y gráfico de los últimos 6 meses.

**Reglas importantes**
- Al marcar una clase como realizada pasa automáticamente a pendiente de cobro, con su precio.
- Un pago puede cubrir varias clases y puede ser parcial. Se reparte de la clase más antigua a la más reciente. Si sobra dinero, queda como **saldo a favor** del alumno, que se puede aplicar después desde su ficha.
- Las clases canceladas no cuentan como realizadas ni generan cobros.
- Cambiar una clase de fecha la marca como *reprogramada* y guarda la fecha original.
- En las clases semanales eliges si un cambio afecta **solo a esa sesión** o **a esa y las siguientes**. Nunca se duplican.
- Borrar o cancelar una clase ya cobrada **no borra el pago**: el dinero pasa a saldo a favor del alumno.
- Hay confirmaciones antes de cualquier acción que pueda hacer perder información.

---

## 2. Configurar Supabase (paso a paso)

Supabase guarda tus datos en la nube y los sincroniza entre dispositivos. El plan gratuito es suficiente.

### 2.1 Crear la cuenta y el proyecto

1. Entra en **https://supabase.com** y pulsa **Start your project**. Regístrate con tu cuenta de GitHub o con tu correo.
2. Si te lo pide, crea una organización. Pon cualquier nombre, por ejemplo "Personal", y elige el plan **Free**.
3. Pulsa **New project** y rellena:
   - **Name:** `classio`
   - **Database Password:** pulsa *Generate a password* y guárdala en un lugar seguro. La app no la necesita, pero Supabase te la puede pedir en el futuro.
   - **Region:** *West EU (Ireland)* o *Central EU (Frankfurt)*, las más cercanas a España.
4. Pulsa **Create new project** y espera uno o dos minutos a que termine de prepararse.

### 2.2 Crear las tablas

1. En el menú de la izquierda, entra en **SQL Editor** (icono `>_`).
2. Pulsa **New query** (o el botón **+**).
3. Abre el archivo [`supabase/schema.sql`](supabase/schema.sql) de este repositorio, copia **todo** su contenido y pégalo en el editor.
4. Pulsa **Run** (abajo a la derecha). Debe aparecer *"Success. No rows returned"*.

Esto crea las tablas, la seguridad (cada usuario solo puede ver sus propios datos) y activa la sincronización en tiempo real. Puedes ejecutarlo varias veces sin problema.

### 2.3 Crear tu usuario y cerrar el registro

La app es privada: solo entra quien tenga un usuario creado por ti.

1. Menú izquierdo → **Authentication** → **Users** → botón **Add user** → **Create new user**.
2. Escribe tu correo y una contraseña, y **marca la casilla "Auto Confirm User"**. Pulsa **Create user**.
3. Para que nadie más pueda registrarse: **Authentication** → **Sign In / Providers** (en algunas versiones, *Providers* o *Settings*). Desactiva **"Allow new users to sign up"** y guarda.

### 2.4 Copiar las claves para la app

1. Ve a **Project Settings** (rueda dentada abajo a la izquierda) → **Data API** (o **API**, según la versión).
2. Copia la **Project URL** (algo como `https://abcdefghijk.supabase.co`).
3. Ve a **API Keys** y copia la clave **`anon` `public`** (empieza por `eyJ...`). Si tu panel muestra una **Publishable key** (empieza por `sb_publishable_...`), también sirve.

> Estas dos claves son **públicas por diseño**: van dentro de la web. Tus datos están protegidos por el inicio de sesión y por Row Level Security. **No uses nunca la clave `service_role` ni la `secret`.**

### 2.5 Nota sobre el plan gratuito

Supabase **pausa los proyectos gratuitos tras unos 7 días sin actividad**. Si usas la app a diario no pasará. Si alguna vez la app no sincroniza, entra en supabase.com y pulsa **Restore project**: los datos no se pierden. Mientras tanto la app sigue funcionando sin conexión con los datos de tu dispositivo.

---

## 3. Publicar en GitHub Pages (paso a paso)

El repositorio ya incluye el flujo automático [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml). Cada vez que se actualiza la rama `main`, ese flujo prueba la app, la compila y la publica.

### 3.1 Guardar las claves de Supabase en GitHub

1. En GitHub, abre el repositorio → **Settings** → **Secrets and variables** → **Actions**.
2. Pulsa **New repository secret** y crea estos dos secretos, respetando las mayúsculas:

| Name | Secret |
|------|--------|
| `VITE_SUPABASE_URL` | La Project URL del paso 2.4 |
| `VITE_SUPABASE_ANON_KEY` | La clave `anon public` (o *publishable*) del paso 2.4 |

### 3.2 Activar GitHub Pages

1. **Settings** → **Pages**.
2. En **Build and deployment** → **Source**, elige **GitHub Actions**.

### 3.3 Publicar

1. Lleva el código a la rama `main`, por ejemplo fusionando la rama de trabajo con un Pull Request.
2. Abre la pestaña **Actions** del repositorio y espera a que el flujo *"Publicar en GitHub Pages"* termine en verde (unos 2 minutos).
3. La app queda publicada en: **https://secundariaxdx-dot.github.io/Classio/**

> Si cambiaste las claves después de publicar, ve a **Actions** → *Publicar en GitHub Pages* → **Run workflow** para volver a compilar.

---

## 4. Instalar la app

Primero abre **https://secundariaxdx-dot.github.io/Classio/** e inicia sesión.

**iPhone / iPad (Safari)**
1. Abre la dirección en **Safari** (en iPhone tiene que ser Safari).
2. Pulsa el botón **Compartir** (el cuadrado con una flecha hacia arriba).
3. Baja y pulsa **Añadir a pantalla de inicio** → **Añadir**.
4. Abre Classio desde el icono: se verá a pantalla completa, como una app.

**Android (Chrome)**
1. Abre la dirección en Chrome.
2. Menú **⋮** → **Instalar aplicación** (o *Añadir a pantalla de inicio*).

**Ordenador**
- **Chrome / Edge (Windows, Mac, Linux):** pulsa el icono de instalar (una pantalla con una flecha) a la derecha de la barra de direcciones, o ve al menú → *Enviar, guardar y compartir* → **Instalar página como aplicación**.
- **Safari en Mac (macOS Sonoma o posterior):** menú **Archivo** → **Añadir al Dock**.

---

## 5. Actualizar la aplicación

- Cualquier cambio que llegue a `main` se publica solo (ver la pestaña **Actions**).
- Las apps instaladas se actualizan solas: la próxima vez que abras Classio con internet descargará la versión nueva. Si no la ves, ciérrala del todo y vuelve a abrirla.
- Si cambias la base de datos, ejecuta de nuevo el SQL correspondiente en Supabase.

---

## 6. Desarrollo en local

Necesitas Node.js 20 o superior.

```bash
npm install
cp .env.example .env.local   # y rellena VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY
npm run dev                  # http://localhost:5173
npm test                     # pruebas de la lógica y de la sincronización
npm run build                # compilación de producción en dist/
```

Si `.env.local` no existe, la app arranca en **modo local**: funciona entera pero solo guarda los datos en ese navegador, sin inicio de sesión ni sincronización. Es útil para probar.

### Variables de entorno

| Variable | Dónde se usa | Descripción |
|----------|--------------|-------------|
| `VITE_SUPABASE_URL` | `.env.local` y secreto de GitHub | URL del proyecto Supabase |
| `VITE_SUPABASE_ANON_KEY` | `.env.local` y secreto de GitHub | Clave pública `anon` / *publishable* |
| `BASE_PATH` | Solo en el flujo de GitHub Actions (automática) | Ruta de publicación, `/Classio/` |

---

## 7. Cómo funciona por dentro

```
src/
  lib/
    types.ts       Tipos de datos
    dates.ts       Fechas en formato español (dd/mm/aaaa), semanas de lunes a domingo
    money.ts       Euros, cálculos en céntimos (sin errores de redondeo)
    domain.ts      Reglas: calendario, series recurrentes, pagos, ingresos
    store.ts       Almacén local + sincronización con Supabase
    supabase.ts    Cliente de Supabase
  views/           Semana, Alumnos, Ingresos y formularios
  ui/              Componentes comunes (modales, confirmaciones, iconos)
supabase/schema.sql  Tablas, seguridad (RLS) y realtime
```

**Tablas:** `students`, `series` (clases semanales fijas), `lessons`, `payments` y `payment_allocations` (qué parte de cada pago cubre cada clase).

**Clases recurrentes sin duplicados.** Una serie ("martes 17:00") no crea filas por adelantado. El calendario calcula las sesiones al vuelo y solo se guarda una sesión cuando la tocas (realizada, cancelada, movida, con notas…). Su identificador se calcula a partir de la serie y la fecha, así que aunque la marques a la vez en dos dispositivos sin conexión nunca se duplica. Cambiar "esta y las siguientes" divide la serie en esa fecha y deja intacto el historial anterior.

**Sincronización.**
1. Cada cambio se aplica al instante en el dispositivo y se guarda en IndexedDB.
2. Se envía a Supabase en orden. El envío es idempotente: repetirlo no duplica nada.
3. Los demás dispositivos lo reciben al momento por Realtime y, como respaldo, con una descarga incremental al abrir la app, al volver a ella y cada minuto.
4. Los borrados son lógicos (`deleted_at`) para que también se sincronicen.
5. Conflictos: si el mismo registro se modifica en dos dispositivos **a la vez y ambos sin conexión**, prevalece el último que se sincroniza.

**Caché (service worker).** La aplicación (HTML, JS, CSS e iconos) se guarda para abrir sin conexión. Las peticiones a Supabase **nunca** se guardan en la caché del service worker: los datos sin conexión los gestiona la propia app.

**Seguridad.** Row Level Security en todas las tablas (`user_id = auth.uid()`). El servidor fija `updated_at` y no permite cambiar el propietario de un registro.
