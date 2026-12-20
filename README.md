# PadelUrdas

Aplicación web progresiva para registrar sets de pádel, consultar clasificaciones, estadísticas e informes PDF.

## Arquitectura

- Frontend: HTML, CSS y JavaScript sin framework.
- Datos y API: Google Sheets + Google Apps Script.
- Instalación: PWA mediante Service Worker y Web App Manifest.
- Publicación del frontend: Netlify Drop u otro hosting estático.

## Puesta en marcha

Consulta [LEEME.txt](LEEME.txt) para conectar la hoja de cálculo y desplegar la aplicación. El código de backend está en `apps-script/Codigo.gs`.

## Importante: acceso sin inicio de sesión

PadelUrdas está diseñada para abrirse sin contraseña ni registro. Con la configuración de Apps Script descrita en la guía (ejecutar como propietario y acceso para cualquier persona), el endpoint es público: cualquiera que consiga su URL puede intentar leer datos y enviar operaciones. La URL y una clave incluida en JavaScript no son credenciales privadas.

El backend valida ahora los campos y las operaciones para proteger la integridad de los datos, pero **eso no equivale a autenticar a las personas**. No guardes en esta hoja información sensible o confidencial. Para restringir el acceso exclusivamente a un grupo, sería necesario introducir identidad (por ejemplo, cuentas Google) o cambiar a un backend con autenticación verificable; no existe una forma segura de hacerlo manteniendo una web anónima y sin credenciales.

## Desarrollo y comprobaciones

GitHub Actions comprueba la sintaxis de los archivos JavaScript y del Apps Script en cada push y pull request. La ejecución real contra Google Sheets debe probarse en un entorno de prueba antes de publicar una nueva versión.
