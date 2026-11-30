from django.db import migrations


# Solo proyectos con la plantilla genérica (proyecto_detalle.html), que muestra
# una tarjeta "Ver código en GitHub" para URLs de github.com.
# ForestIA tiene plantilla propia con demos locales: su enlace va en el banner.
URLS_DEMO = {
    'concetour3d': 'https://github.com/catau1625/conceTour3D',
}


def agregar_urls_demo(apps, schema_editor):
    Proyecto = apps.get_model('core', 'Proyecto')
    for slug, url in URLS_DEMO.items():
        Proyecto.objects.filter(slug=slug).update(url_demo=url)


def quitar_urls_demo(apps, schema_editor):
    Proyecto = apps.get_model('core', 'Proyecto')
    for slug in URLS_DEMO:
        Proyecto.objects.filter(slug=slug).update(url_demo='')


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0004_seed_forestia'),
    ]

    operations = [
        migrations.RunPython(agregar_urls_demo, quitar_urls_demo),
    ]
