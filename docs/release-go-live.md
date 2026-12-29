# Putting the iOS 3.0.0 / Android 1.8.0 pages live

The branch `release/3.0.0-1.8.0` is written as if both apps are out. Pushing `main` publishes the site
and the packs Worker, so merge only when the owner says so.

All switches are in `content/product.json`. A deploy stops while any page still says "Date to be set".

## Both apps are live

1. Set `ios_release_date`, `android_release_date` and `shared_release_date` (for example "Jan 5, 2027" or "Jan 5-7, 2027").
2. Set `current_releases.verified_at` to today.

## Only one app is live

Example: iOS is live and Android is not.

1. Set `ios_release_date` to the date, `android_release_date` to "Coming soon" and `shared_release_date` to "iOS Jan 5, 2027 · Android soon".
2. Put `current_releases.android` back to 1.7.0, and change the expected version in
   `tests/test_publication_enhancements.py` and `tests/browser/performance.spec.cjs` (its first check).
3. Set `site_notice`. It shows at the top of every page, and the build stops without it. For example:
   "On Android, the new panel engine, CBR comics, free Komga and phrases arrive with Sutra 1.8.0, coming soon. Until then, Komga on Android needs Sutra Pro."
4. Set `availability_note` to "New in Sutra 3.0.0 for iOS. On Android this arrives with 1.8.0, coming soon."
5. Set `new_features_status` to "Available now · iOS. Android soon".

When the second app is live: undo steps 2 to 5 (`site_notice` back to empty, `availability_note` to
"New in Sutra 3.0.0 for iOS and 1.8.0 for Android.", `new_features_status` to "Available now · iOS and Android")
and follow "Both apps are live".

## App Store custom product pages (koustavdg/sutra#1195)

When Apple approves a custom product page, paste its URL (`https://apps.apple.com/...id6780096864?ppid=...`, any country) into
`stores.ios.custom_product_pages` in `content/product.json`. Every App Store link on that page, menu
included, then goes there. Empty means the normal listing. The build refuses any other URL.

## Every time

0. Merge `origin/main` into this branch first. Recheck any page added since for Komga, CBR and Pro claims:
   pages published before the release describe the older app versions.
1. When the app release merges, `support-repo` publishes new privacy policies. Copy both word for word into
   `content/policies/` and update the hashes and dates in `content/policies/sources.json`.
2. Build, run the checks and look at the pages, then merge with `--no-ff`.
3. Share the Poirot phrase pack only after both apps are live: older versions cannot import it.
