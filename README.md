# What does your photo say about you? / ماذا تقول صورتك عنك؟

A Data Privacy course project. Drop in a photo and the site shows the metadata hidden inside it, then wipes it:

1. **Location:** the GPS coordinates and altitude where the photo was taken, shown as a pin on a 3D globe.
2. **Who and when:** the exact time (with time zone), the phone or camera model, lens, OS version, and, when present, the owner's name, the serial number and a hidden thumbnail.
3. **Wipe:** a clean copy with no metadata, checked again with the same reader to prove it now says nothing.

## Privacy by design

A page that asks for your photos has to show it doesn't keep them:

| Step | Where it runs | What leaves the device |
|---|---|---|
| Reading the metadata | In the browser, with a hand-written Exif reader (`js/exif.js`). | Nothing |
| Wiping (JPEG) | In the browser. The metadata segments are cut out byte by byte; the image data is not touched, so the quality stays the same. | Nothing |
| Wiping (rotated JPEG, PNG, WebP) | In the browser. The picture is drawn onto a canvas and saved again, which carries no metadata. | Nothing |

The page sets a Content-Security-Policy with `connect-src 'none'`, so the browser itself refuses any request the page's code might try to send. There is no backend, no storage, no analytics and no cookies. The only outside requests are the page's own files and the Google Fonts stylesheet. The "Open in map" link is the one way coordinates can leave, and only if the user clicks it.

## Files

```
index.html        page structure and the security policy
css/style.css     design
js/i18n.js        Arabic and English text
js/exif.js        metadata reader and wiper (JPEG, PNG, WebP)
js/app.js         page logic
js/scene.js       3D globe
js/land.js        land dots for the globe (from Natural Earth)
js/sample.js      the sample photo, embedded so nothing has to be fetched
img/sample.jpg    the same sample photo
vendor/           three.js, GSAP
```

## Run locally

```
python -m http.server 8000
```

Then open http://localhost:8000.

## Credits

- Exif tags: [CIPA DC-008 Exif 2.32](https://www.cipa.jp/std/documents/e/DC-008-Translation-2019-E.pdf)
- Land outline: [Natural Earth](https://www.naturalearthdata.com) 1:110m (public domain)
- 3D: [three.js](https://threejs.org) (MIT)
- Animation: [GSAP](https://gsap.com) (free under the GSAP standard license)
- Fonts: Alexandria and JetBrains Mono (Google Fonts, OFL)
- Sample photo: generated for this project. Its metadata is made up, with the GPS position set on a public landmark (Elephant Rock, AlUla).
