# Instructivo: integración de pagos con Flow (flow.cl)

> Fecha: 2026-12-01 · Proyecto: Katana Creaciones Web (Django 4.2)
> Objetivo: permitir que un cliente pague servicios directamente en el sitio con Flow
> (Webpay, tarjetas, transferencia, MACH, etc. — los medios contratados en Flow).

---

## 0. Cómo encaja con lo que ya existe

Hoy el carrito es **100% client-side** (`static/js/carrito.js`, estado en `localStorage`)
y al "Solicitar cotización" solo precarga el formulario de contacto. Con Flow, el flujo cambia a:

```
Cliente arma carrito → POST al servidor → Django crea la Orden (precios desde la BD,
NUNCA desde el navegador) → Django llama a Flow payment/create → cliente paga en Flow →
Flow avisa por webhook (urlConfirmation) → Django verifica con payment/getStatus y
marca la orden como pagada → cliente vuelve a /pagos/retorno/ y ve su comprobante.
```

El modelo `core.Compra` (cliente, producto, fecha, pagado) sirve de base; se recomienda
un modelo nuevo `OrdenPago` para agrupar varios ítems del carrito en una sola transacción
(ver sección 4).

---

## 1. Requisitos previos (cuenta Flow)

Flow tiene **dos plataformas separadas**, cada una con sus propias credenciales:

| Entorno | Sitio | Endpoint API |
|---|---|---|
| **Sandbox** (pruebas, dinero falso) | https://sandbox.flow.cl | `https://sandbox.flow.cl/api` |
| **Producción** (cobros reales) | https://www.flow.cl | `https://www.flow.cl/api` |

Pasos:

1. Crear cuenta en **sandbox.flow.cl** primero (para probar sin cobrar de verdad).
2. Dentro del panel Flow: **Integraciones → Integración por API** → obtener `apiKey` y `secretKey`.
3. Repetir en **www.flow.cl** cuando todo esté probado (producción).
4. ⚠️ La `secretKey` es un secreto tipo contraseña: jamás va en git ni en el navegador.

### Tarjetas de prueba (solo sandbox)

- **Tarjeta Chile:** `4051885600446623` · RUT banco: `11111111-1` · Clave: `123`
- También permite simular otros medios (cualquier celular en Yape/efectivo).

---

## 2. Configuración en el proyecto

Agregar al `.env` del droplet (`/home/katana/katana_creaciones/.env`) y al `.env.example`:

```bash
FLOW_API_KEY=TU-API-KEY
FLOW_SECRET_KEY=TU-SECRET-KEY
FLOW_API_URL=https://sandbox.flow.cl/api    # cambiar a https://www.flow.cl/api en producción
FLOW_SANDBOX=true                            # false en producción
```

En `katana/settings.py`:

```python
FLOW_API_KEY = os.environ.get('FLOW_API_KEY', '')
FLOW_SECRET_KEY = os.environ.get('FLOW_SECRET_KEY', '')
FLOW_API_URL = os.environ.get('FLOW_API_URL', 'https://sandbox.flow.cl/api')
FLOW_SANDBOX = os.environ.get('FLOW_SANDBOX', 'true').lower() == 'true'
```

**Importante para el webhook**: Cloudflare y Django CSRF bloquearían el POST de Flow.
La vista de confirmación debe ser `@csrf_exempt` (ver sección 5) — la seguridad real
viene de verificar la firma con Flow, no del token CSRF.

---

## 3. La firma HMAC-SHA256 (corazón de la API)

**Toda** llamada a Flow debe firmarse así:

1. Tomar todos los parámetros (menos `s`, que es donde va la firma).
2. Ordenarlos alfabéticamente por nombre.
3. Concatenar `nombre + valor` de cada uno, sin separadores:
   `amount5000apiKeyXXXX-XXXXcurrencyCLP`
4. Firmar ese string con HMAC-SHA256 usando la `secretKey`.
5. Enviar la firma como parámetro `s`.

Servicio reutilizable — crear `core/flow.py`:

```python
"""Cliente mínimo para la API REST de Flow.cl"""
import hashlib
import hmac

import requests
from django.conf import settings


def firmar(params: dict, secret: str) -> str:
    """Firma los parámetros según reglas de Flow (orden alfabético + concat)."""
    ordenado = sorted(params.items())
    a_firmar = "".join(f"{k}{v}" for k, v in ordenado)
    return hmac.new(secret.encode(), a_firmar.encode(), hashlib.sha256).hexdigest()


def llamar(metodo: str, endpoint: str, params: dict) -> dict:
    """Llama a la API de Flow con firma incluida."""
    params = dict(params)
    params["apiKey"] = settings.FLOW_API_KEY
    params["s"] = firmar(params, settings.FLOW_SECRET_KEY)
    url = f"{settings.FLOW_API_URL}{endpoint}"
    if metodo == "POST":
        r = requests.post(url, data=params, timeout=15)
    else:
        r = requests.get(url, params=params, timeout=15)
    r.raise_for_status()
    return r.json()
```

(`requests` ya debería estar; si no, agregarlo a `requirements.txt`.)

---

## 4. Modelo de datos

```python
class OrdenPago(models.Model):
    ESTADOS = [
        ('pendiente', 'Pendiente'),
        ('pagada', 'Pagada'),
        ('rechazada', 'Rechazada'),
        ('anulada', 'Anulada'),
    ]
    # commerceOrder: identificador ÚNICO que Flow exige por transacción
    codigo = models.CharField(max_length=40, unique=True)     # ej. "KAT-2026-000123"
    detalle = models.JSONField()                              # snapshot del carrito [{id, nombre, precio, cantidad}]
    monto = models.PositiveIntegerField()                     # CLP, calculado en el SERVIDOR
    email = models.EmailField()
    estado = models.CharField(max_length=12, choices=ESTADOS, default='pendiente')
    flow_token = models.CharField(max_length=60, blank=True)  # token de Flow
    flow_order = models.CharField(max_length=30, blank=True)  # n° de orden Flow (viene en getStatus)
    creada = models.DateTimeField(auto_now_add=True)
    pagada_en = models.DateTimeField(null=True, blank=True)
```

Reglas de oro:

- **El monto se calcula en el servidor** leyendo `Producto.precio` desde la BD según los IDs
  que manda el carrito. Jamás confiar en precios enviados desde el navegador (cualquiera
  puede editarlos con DevTools).
- `codigo` (commerceOrder) debe ser único y correlativo/aleatorio; Flow rechaza duplicados.

---

## 5. Vistas y URLs

Agregar a `core/urls.py`:

```python
path('pagos/iniciar/', views.pago_iniciar, name='pago_iniciar'),            # POST desde el carrito
path('pagos/confirmacion/', views.pago_confirmacion, name='pago_confirmacion'),  # webhook Flow
path('pagos/retorno/', views.pago_retorno, name='pago_retorno'),            # vuelve el cliente
```

### 5.1 Crear la orden y redirigir a Flow

```python
import json
import uuid
from django.shortcuts import redirect
from django.views.decorators.http import require_POST
from .models import OrdenPago, Producto
from . import flow

@require_POST
def pago_iniciar(request):
    datos = json.loads(request.body)
    items = datos.get('items', [])            # [{id, cantidad}] — SIN precios
    email = datos.get('email', '')

    # Calcular monto desde la BD (nunca del cliente)
    monto = 0
    detalle = []
    for it in items:
        p = Producto.objects.get(pk=it['id'], activo=True)
        cant = max(1, int(it.get('cantidad', 1)))
        monto += p.precio * cant
        detalle.append({'id': p.id, 'nombre': p.nombre, 'precio': p.precio, 'cantidad': cant})

    orden = OrdenPago.objects.create(
        codigo=f"KAT-{uuid.uuid4().hex[:12].upper()}",
        detalle=detalle, monto=monto, email=email,
    )

    resp = flow.llamar('POST', '/payment/create', {
        'commerceOrder': orden.codigo,
        'subject': f'Servicios Katana Creaciones ({orden.codigo})',
        'currency': 'CLP',
        'amount': monto,
        'email': email,
        'urlConfirmation': 'https://katanacreacionesweb.cl/pagos/confirmacion/',
        'urlReturn': 'https://katanacreacionesweb.cl/pagos/retorno/',
        'paymentMethod': 9,               # 9 = todos los medios de pago contratados
        'timeout': 3600,                  # la orden expira en 1 hora
    })
    orden.flow_token = resp['token']
    orden.save(update_fields=['flow_token'])

    # Redirigir al checkout de Flow: url + "?token=" + token
    return redirect(f"{resp['url']}?token={resp['token']}")
```

### 5.2 Webhook de confirmación (lo que marca el pago como real)

```python
from django.http import HttpResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST
from django.utils import timezone

@csrf_exempt           # Flow no conoce nuestro CSRF; la seguridad es la verificación con la API
@require_POST
def pago_confirmacion(request):
    token = request.POST.get('token', '')
    if not token:
        return HttpResponse(status=400)

    # SIEMPRE consultar el estado a Flow; no confiar en lo que llega por POST
    estado = flow.llamar('GET', '/payment/getStatus', {'token': token})

    try:
        orden = OrdenPago.objects.get(codigo=estado['commerceOrder'])
    except OrdenPago.DoesNotExist:
        return HttpResponse(status=404)

    # Idempotencia: Flow puede reintentar el webhook; no procesar dos veces
    if orden.estado == 'pagada':
        return HttpResponse('OK')

    # Verificar monto antes de aprobar (anti-fraude)
    if estado.get('status') == 2 and int(estado.get('amount', 0)) == orden.monto:
        orden.estado = 'pagada'
        orden.pagada_en = timezone.now()
        orden.flow_order = str(estado.get('flowOrder', ''))
        orden.save()
        # Aquí: registrar Compra(s), enviar email de confirmación, etc.
    else:
        orden.estado = 'rechazada'
        orden.save()

    return HttpResponse('OK')   # Flow espera 200; si no, reintenta
```

Estados de Flow en `getStatus`: `1` = pendiente, **`2` = pagada**, `3` = rechazada, `4` = anulada.

### 5.3 Retorno del cliente (lo que ve el usuario)

```python
def pago_retorno(request):
    token = request.POST.get('token') or request.GET.get('token')   # Flow retorna con POST
    contexto = {'orden': None}
    if token:
        estado = flow.llamar('GET', '/payment/getStatus', {'token': token})
        try:
            contexto['orden'] = OrdenPago.objects.get(codigo=estado['commerceOrder'])
        except OrdenPago.DoesNotExist:
            pass
    return render(request, 'pago_retorno.html', contexto)
```

Crear `templates/pago_retorno.html`: pantalla de éxito ("¡Pago recibido! Te contactaremos…")
o de error según `orden.estado`. Nunca mostrar "pagado" sin que el webhook lo haya confirmado
(o al menos verificar `getStatus` aquí mismo, como arriba).

### 5.4 Conectar el carrito

En `static/js/carrito.js`, el botón "Solicitar cotización" hoy redirige a `/contacto/`.
Agregar un segundo botón "Pagar ahora" (o reemplazar según decisión de negocio) que haga:

```js
fetch('/pagos/iniciar/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrftoken },
    body: JSON.stringify({
        email: emailDelCliente,   // pedirlo en un mini-form antes de pagar
        items: carrito.map(i => ({ id: i.id, cantidad: i.cantidad }))
    })
}).then(r => { window.location.href = r.url; });   // redirige al checkout Flow
```

Nota: el `id` del carrito hoy es el slug o pk del producto — asegurarse de que
`data-id` en los botones "Agregar" lleve la **pk numérica** de `Producto`.

---

## 6. Plan de pruebas (sandbox)

1. `.env` con credenciales de **sandbox** + `FLOW_API_URL=https://sandbox.flow.cl/api`.
2. Reiniciar gunicorn y hacer una compra de prueba con la tarjeta `4051885600446623`
   (RUT `11111111-1`, clave `123`).
3. Verificar: la orden queda `pendiente` al crearla → al pagar, el webhook la marca `pagada`
   (revisar `journalctl -u gunicorn` y el admin).
4. Probar también un pago **rechazado** y uno **abandonado** (no completar el checkout):
   la orden debe quedar pendiente/rechazada sin errores.
5. Probar el webhook dos veces con el mismo token → no debe duplicar nada (idempotencia).

> ⚠️ Para que el webhook funcione en pruebas, Flow debe alcanzar la URL pública:
> usar el dominio real (no localhost). Si se quiere probar local, exponer con un túnel
> (ngrok/cloudflared) y usar esa URL en `urlConfirmation`.

---

## 7. Paso a producción (checklist)

- [ ] Cuenta productiva en www.flow.cl con medios de pago contratados
- [ ] `apiKey`/`secretKey` productivas en el `.env` del droplet
- [ ] `FLOW_API_URL=https://www.flow.cl/api` y `FLOW_SANDBOX=false`
- [ ] `sudo systemctl restart gunicorn` (o push que gatille el auto-deploy)
- [ ] Compra real de monto bajo ($1.000) para validar, luego reembolsarla desde el panel Flow
  (`refund/create` existe en la API si se quiere automatizar)
- [ ] Monitorear los primeros días: órdenes pagadas sin webhook recibido = problema

---

## 8. Notas de seguridad

| Riesgo | Mitigación ya indicada |
|---|---|
| Cliente modifica precios | Monto calculado en servidor desde la BD |
| POST falso al webhook | Siempre verificar con `payment/getStatus` a la API |
| Webhook duplicado | Idempotencia: ignorar si la orden ya está `pagada` |
| Fraude de monto | Comparar `amount` de Flow con `orden.monto` antes de aprobar |
| Secreto expuesto | `secretKey` solo en `.env` del droplet, nunca en git ni en JS |
| CSRF | Solo la vista webhook es `@csrf_exempt`; el resto del sitio intacto |

## 9. Referencias

- Documentación oficial API: https://developers.flow.cl/api
- Sandbox: https://sandbox.flow.cl
- Panel producción: https://www.flow.cl → Integraciones → Integración por API
