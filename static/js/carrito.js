/* ============================================================
   Katana Creaciones Web — Carrito de cotización
   100% client-side: estado en localStorage, sin backend.
   Al solicitar cotización, el resumen viaja a /contacto/ y se
   pre-carga en el formulario (que usa el pipeline existente
   de MensajeContacto + email).
   ============================================================ */
(function () {
    'use strict';

    var CLAVE_CARRITO = 'katana-carrito-v1';
    var CLAVE_PENDIENTE = 'katana-cotizacion-pendiente';

    var formatoCLP = new Intl.NumberFormat('es-CL', {
        style: 'currency', currency: 'CLP', maximumFractionDigits: 0
    });

    /* ---------- Estado ---------- */

    function leerCarrito() {
        try {
            var items = JSON.parse(localStorage.getItem(CLAVE_CARRITO)) || [];
            return items.filter(function (i) {
                return i && i.id && i.nombre && Number.isFinite(i.precio) && i.cantidad > 0;
            });
        } catch (e) { return []; }
    }

    function guardarCarrito(items) {
        try { localStorage.setItem(CLAVE_CARRITO, JSON.stringify(items)); } catch (e) { /* sin storage */ }
    }

    var carrito = leerCarrito();

    function totalItems() {
        return carrito.reduce(function (acc, i) { return acc + i.cantidad; }, 0);
    }

    function totalPrecio() {
        return carrito.reduce(function (acc, i) { return acc + i.precio * i.cantidad; }, 0);
    }

    /* ---------- Drawer ---------- */

    var drawer, overlay, lista, totalEl, badge, btnVaciar, btnCotizar;

    function renderizar() {
        var n = totalItems();
        badge.textContent = n;
        badge.hidden = n === 0;

        if (carrito.length === 0) {
            lista.innerHTML =
                '<li class="carrito-vacio">' +
                '<span class="carrito-vacio-icono" aria-hidden="true">🛒</span>' +
                'Tu carrito está vacío.<br>Agrega un servicio desde el catálogo.' +
                '</li>';
        } else {
            lista.innerHTML = carrito.map(function (i) {
                var esMes = i.unidad === 'mes';
                return '' +
                '<li class="carrito-item" data-id="' + i.id + '">' +
                    '<div class="carrito-item-info">' +
                        '<strong>' + escapeHtml(i.nombre) + '</strong>' +
                        '<span class="carrito-item-precio">' + formatoCLP.format(i.precio) + ' / ' + i.unidad + '</span>' +
                    '</div>' +
                    '<div class="carrito-item-acciones">' +
                        '<div class="carrito-cantidad">' +
                            '<button type="button" data-accion="menos" aria-label="Disminuir cantidad de ' + escapeHtml(i.nombre) + '">−</button>' +
                            '<span aria-live="polite">' + i.cantidad + (esMes ? '<small> meses</small>' : '') + '</span>' +
                            '<button type="button" data-accion="mas" aria-label="Aumentar cantidad de ' + escapeHtml(i.nombre) + '">+</button>' +
                        '</div>' +
                        '<strong class="carrito-item-subtotal">' + formatoCLP.format(i.precio * i.cantidad) + '</strong>' +
                        '<button type="button" class="carrito-quitar" data-accion="quitar" aria-label="Quitar ' + escapeHtml(i.nombre) + '">✕</button>' +
                    '</div>' +
                '</li>';
            }).join('');
        }

        totalEl.textContent = formatoCLP.format(totalPrecio());
        btnVaciar.hidden = carrito.length === 0;
        btnCotizar.disabled = carrito.length === 0;
    }

    function escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function abrirCarrito() {
        drawer.classList.add('abierto');
        overlay.classList.add('abierto');
        drawer.removeAttribute('hidden');
        overlay.removeAttribute('hidden');
        document.body.style.overflow = 'hidden';
        drawer.querySelector('.carrito-cerrar').focus();
    }

    function cerrarCarrito() {
        drawer.classList.remove('abierto');
        overlay.classList.remove('abierto');
        drawer.setAttribute('hidden', '');
        overlay.setAttribute('hidden', '');
        document.body.style.overflow = '';
    }

    /* ---------- Acciones ---------- */

    function agregar(datos) {
        var existente = carrito.find(function (i) { return i.id === datos.id; });
        if (existente) {
            existente.cantidad += 1;
        } else {
            carrito.push({
                id: datos.id,
                nombre: datos.nombre,
                precio: datos.precio,
                unidad: datos.unidad || 'proyecto',
                cantidad: 1
            });
        }
        guardarCarrito(carrito);
        renderizar();
        abrirCarrito();
    }

    function cambiarCantidad(id, delta) {
        var item = carrito.find(function (i) { return i.id === id; });
        if (!item) return;
        item.cantidad += delta;
        if (item.cantidad <= 0) {
            carrito = carrito.filter(function (i) { return i.id !== id; });
        }
        guardarCarrito(carrito);
        renderizar();
    }

    function quitar(id) {
        carrito = carrito.filter(function (i) { return i.id !== id; });
        guardarCarrito(carrito);
        renderizar();
    }

    function textoCotizacion() {
        var lineas = carrito.map(function (i) {
            return '- ' + i.nombre + ' x' + i.cantidad + ' (' + formatoCLP.format(i.precio * i.cantidad) + ')';
        });
        return 'Hola, quiero solicitar una cotización:\n\n' +
            lineas.join('\n') +
            '\n\nTotal estimado: ' + formatoCLP.format(totalPrecio()) +
            '\n\nDetalles de mi proyecto: ';
    }

    function solicitarCotizacion(urlContacto) {
        try { localStorage.setItem(CLAVE_PENDIENTE, textoCotizacion()); } catch (e) { /* sin storage */ }
        window.location.href = urlContacto;
    }

    /* ---------- Precarga en /contacto/ ---------- */

    function precargarFormulario() {
        var pendiente = null;
        try {
            pendiente = localStorage.getItem(CLAVE_PENDIENTE);
            localStorage.removeItem(CLAVE_PENDIENTE);
        } catch (e) { return; }
        if (!pendiente) return;

        var asunto = document.getElementById('id_asunto');
        var descripcion = document.getElementById('id_descripcion');
        if (asunto && !asunto.value) asunto.value = 'Solicitud de cotización desde el carrito';
        if (descripcion && !descripcion.value) {
            descripcion.value = pendiente;
            descripcion.focus();
            var aviso = document.getElementById('aviso-cotizacion');
            if (aviso) aviso.hidden = false;
        }
    }

    /* ---------- Init ---------- */

    document.addEventListener('DOMContentLoaded', function () {
        drawer = document.getElementById('carrito-drawer');
        overlay = document.getElementById('carrito-overlay');
        if (!drawer || !overlay) return;

        lista = document.getElementById('carrito-lista');
        totalEl = document.getElementById('carrito-total');
        badge = document.getElementById('carrito-badge');
        btnVaciar = document.getElementById('carrito-vaciar');
        btnCotizar = document.getElementById('carrito-cotizar');

        document.getElementById('btnCarrito').addEventListener('click', abrirCarrito);
        drawer.querySelector('.carrito-cerrar').addEventListener('click', cerrarCarrito);
        overlay.addEventListener('click', cerrarCarrito);
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && drawer.classList.contains('abierto')) cerrarCarrito();
        });

        // Botones "Agregar al carrito" del catálogo
        document.querySelectorAll('[data-agregar-carrito]').forEach(function (btn) {
            btn.addEventListener('click', function (e) {
                e.preventDefault();
                agregar({
                    id: btn.getAttribute('data-id'),
                    nombre: btn.getAttribute('data-nombre'),
                    precio: parseInt(btn.getAttribute('data-precio'), 10),
                    unidad: btn.getAttribute('data-unidad')
                });
            });
        });

        // Delegación de acciones dentro del drawer
        lista.addEventListener('click', function (e) {
            var btn = e.target.closest('[data-accion]');
            if (!btn) return;
            var id = btn.closest('.carrito-item').getAttribute('data-id');
            var accion = btn.getAttribute('data-accion');
            if (accion === 'mas') cambiarCantidad(id, 1);
            else if (accion === 'menos') cambiarCantidad(id, -1);
            else if (accion === 'quitar') quitar(id);
        });

        btnVaciar.addEventListener('click', function () {
            carrito = [];
            guardarCarrito(carrito);
            renderizar();
        });

        btnCotizar.addEventListener('click', function () {
            solicitarCotizacion(btnCotizar.getAttribute('data-url'));
        });

        renderizar();
        precargarFormulario();
    });
})();
