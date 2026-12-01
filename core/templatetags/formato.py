"""Filtros de formato para plantillas."""
from django import template

register = template.Library()


@register.filter
def clp(valor):
    """Formatea un entero con punto como separador de miles (formato chileno).

    Ej: 350000 -> "350.000". Evita el espacio duro (U+00A0) que usa
    intcomma con la localización es-CL y que visualmente separa la cifra.
    """
    try:
        return f"{int(valor):,}".replace(",", ".")
    except (TypeError, ValueError):
        return valor
