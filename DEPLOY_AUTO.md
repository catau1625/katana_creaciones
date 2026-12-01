# Guía de despliegue y verificación — katanacreacionesweb.cl

> **Actualizado: 2026-12-01** · Repo: https://github.com/catau1625/katana_creaciones · Branch: `main`
> **Estado: ✅ AUTO-DEPLOY ACTIVO.** Cada `git push` a `main` despliega solo en ~18 s.

---

## PARTE 0 — Estado actual

- **Hosting**: Droplet DigitalOcean `143.198.173.51` (nginx → gunicorn → Django 4.2, app en `/home/katana/katana_creaciones`).
- **BD**: Supabase (PostgreSQL) vía `DATABASE_URL` en `/home/katana/katana_creaciones/.env` (NO está en git).
- **Auto-deploy**: `.github/workflows/deploy.yml` → GitHub Actions conecta por SSH como usuario `katana`, hace `git reset --hard origin/main` + `pip install` + `migrate` + `collectstatic` + `sudo systemctl restart gunicorn`. Probado en verde el 2026-11-14 y en cada push posterior.
- **Acceso del dueño al droplet**: consola web de DigitalOcean (SSH root por clave está deshabilitado; los comandos se corren directo en la consola, sin prefijo `ssh`).

---

## PARTE 1 — Flujo normal de trabajo (lo de siempre)

1. Hacer cambios → `git commit` → `git push origin main`.
2. GitHub Actions despliega solo (~18 s). Ver runs en la pestaña **Actions**.
3. Verificación rápida:

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://katanacreacionesweb.cl/   # esperado: 200
```

> ⚠️ **Truco de verificación**: Whitenoise hashea los estáticos (`crecimiento.57934cdac0a9.mp4`).
> Para grepear contenido en el HTML, busca el nombre **sin extensión**: `grep -c "crecimiento"`, no `grep "crecimiento.mp4"`.

---

## PARTE 2 — Deploy MANUAL (fallback, solo si el pipeline falla)

En la consola web del droplet (como root):

```bash
su - katana -c "cd /home/katana/katana_creaciones && git fetch origin && git reset --hard origin/main && ./venv/bin/pip install -r requirements.txt && ./venv/bin/python manage.py migrate --noinput && ./venv/bin/python manage.py collectstatic --noinput"
systemctl restart gunicorn
```

Logs útiles:

```bash
journalctl -u gunicorn -n 100          # logs de la app
tail -50 /var/log/nginx/error.log      # logs de nginx
systemctl status gunicorn nginx        # estado de servicios
```

---

## PARTE 2b — Recrear el auto-deploy desde cero (referencia)

### Secretos del repo (GitHub → Settings → Secrets and variables → Actions)

| Secreto | Valor |
|---|---|
| `KATANA_HOST` | `143.198.173.51` |
| `KATANA_USER` | `katana` |
| `KATANA_SSH_KEY` | Clave privada ed25519 (pareja de `~/.ssh/katana_deploy.pub` en el Mac del dueño) |

> ⚠️ Pegar la clave privada a mano es propenso a errores (`ssh: no key found`). Mejor desde el Mac:
> `gh secret set KATANA_SSH_KEY --repo catau1625/katana_creaciones < ~/.ssh/katana_deploy`

### En el droplet (ya aplicado el 2026-11-14)

- Clave pública en `/home/katana/.ssh/authorized_keys` (permisos 700/600, dueño `katana`).
- `sudo` sin contraseña para el reinicio: `/etc/sudoers.d/katana-gunicorn` →
  `katana ALL=(ALL) NOPASSWD: /usr/bin/systemctl restart gunicorn`

---

## PARTE 3 — Verificación responsive / front-end (aprendizajes 2026-12-01)

### Breakpoints del sitio

| Rango | Layout |
|---|---|
| ≤ 900px | Navbar compacta: logo + carrito + menú hamburguesa ☰ |
| ≤ 1024px | Hero y grills a una columna |
| ≤ 680px | Ajustes móviles (buscador apilado, stats 2 col, footer 1 col) |

> 📌 **Regla de oro del navbar**: el menú completo (logo + 4 enlaces + 2 botones auth + carrito)
> necesita ~855px. Por eso el hamburguesa entra a los 900px, NO a los 680px.
> Si se agregan más elementos al navbar, re-medir antes de bajar el breakpoint.

### Cómo medir overflow horizontal (lo que usamos)

```js
// En consola del navegador (o vía CDP):
const vw = window.innerWidth;
document.querySelectorAll('*').forEach(el => {
  const r = el.getBoundingClientRect();
  if (r.right > vw + 1) console.log(el.tagName, el.className, Math.round(r.right));
});
// Ojo: revisar r.right, NO solo r.width — un elemento puede ser angosto
// pero estar empujado más allá del borde derecho (así se encontró el bug del navbar).
```

### ⚠️ Trampa de Chrome headless en screenshots

`chrome --headless --screenshot --window-size=390,844` **fuerza un layout mínimo de 500px**
en modo desktop y recorta la imagen → simula un overflow falso. Para verificar móvil de verdad,
usar CDP con `Emulation.setDeviceMetricsOverride { mobile: true }` o DevTools del navegador.
Con esa emulación se confirmó que el sitio NO tiene overflow a 390px.

### Carrito de cotización

- Botón navbar: fondo/borde menta (`rgba(91,209,172,...)`) para que destaque sobre el fondo oscuro.
- Drawer: `width: min(420px, 100vw)` → pantalla completa en móvil (UX intencional).
- Precios en JS: `Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' })` → `$350.000`.

### Precios en formato chileno

`intcomma` de Django con `es-CL` inserta un **espacio duro U+00A0** entre miles (`$350 000`,
los ceros se ven "alejados"). Se usa el filtro propio `{% load formato %}` + `{{ p.precio|clp }}`
(`core/templatetags/formato.py`) que da `$350.000`. Aplicado en `productos.html`, `inicio.html`
y `producto_detalle.html`. **No volver a usar `intcomma` para precios.**

---

## PARTE 4 — Referencia rápida

| Qué | URL / dato |
|---|---|
| Repo | https://github.com/catau1625/katana_creaciones |
| Sitio | https://katanacreacionesweb.cl |
| Página ForestIA (tabs + videos + demo embebido) | https://katanacreacionesweb.cl/proyectos/forestia/ |
| App ForestIA | https://forestia.katanacreacionesweb.cl (Droplet `159.89.138.58`, auto-deploy propio) |
| Admin / Panel | `/admin/` · `/panel/` |
| `.env` de producción | `/home/katana/katana_creaciones/.env` (solo en el droplet) |

## Checklist de mantenimiento

- [x] Auto-deploy activo y probado (2026-11-14)
- [x] Catálogo limpio: solo 3 servicios y 3 proyectos reales (seed desactivado, 2026-11-14)
- [x] Front-end: logo oficial, paleta de marca, precios CLP, carrito visible (2026-12-01)
- [x] Responsive verificado con emulación real: móvil 390 / tablet 768 / desktop (2026-12-01)
- [ ] (Opcional) Crear superusuario de ForestIA: `ssh root@159.89.138.58 'cd /opt/forestia && docker compose exec -T web python manage.py createsuperuser'`
