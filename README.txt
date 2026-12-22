AL Saker Telecom - PWA starter

This is the first prototype: Arabic RTL home screen, device intake form, local IndexedDB storage, device list, archive search, and PWA offline shell.

Important:
- The app stores data locally in the browser on this device.
- Do not clear browser/site data before exporting a backup (backup/restore is a later milestone and is not implemented yet).
- PWA installation and service worker require HTTPS hosting or localhost. Opening index.html directly will allow a basic preview, but offline installation will not work.
- This is a starter prototype, not the complete accounting/repair system. Supplier, inventory, customer ledgers, costs, warranty, reports and PDF/image export will be added in later stages.


إصلاح ترحيل البيانات القديمة: عند فتح النسخة الجديدة، تُقرأ الأجهزة المحفوظة في قاعدة alSakerTelecom القديمة وتُنشأ حسابات الزبائن الناقصة وتُربط الأجهزة بها دون حذف الأجهزة.
