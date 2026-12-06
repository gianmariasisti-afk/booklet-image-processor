# Roadmap

Open items, roughly in priority order.

- [x] Password protection (`APP_PASSWORD`) for a single owner account.
- [ ] Separate accounts per person (OAuth or email magic links), if more than one person needs their own archive.
- [ ] PDF upload: rasterise each page server-side and process it as an image.
- [ ] Group pages into booklets, with a booklet-level export (ZIP of crops plus descriptions).
- [ ] Measure detection quality on a set of real scanned pages before changing the model or prompt.
- [ ] Persistent job queue (the in-memory queue resumes unfinished uploads on restart but does not survive multiple server instances).
- [ ] Rate limits per user, to cap API spend.
