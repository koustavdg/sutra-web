# Putting the iOS 3.0.0 / Android 1.8.0 pages live

The branch `release/3.0.0-1.8.0` is written as if both apps are out. Pushing `main` publishes the site
and the packs Worker, so merge only when the owner says so.

All switches are in `content/product.json`. A deploy stops while any page still says "Date to be set".

## Both apps are live

1. Set `ios_release_date`, `android_release_date` and `shared_release_date` (for example "Jan 5, 2027" or "Jan 5-7, 2027").
2. Set `current_releases.verified_at` to today.

## Only one app is live

1. Set that app's date and `shared_release_date` (for example "iOS Jan 5, 2027 · Android soon").
   Set the other app's date to "Coming soon".
2. Put the other app's `current_releases` value back to its live version (iOS 2.9.0 or Android 1.7.0),
   and change the expected version in `tests/test_publication_enhancements.py` and `tests/browser/performance.spec.cjs`.
3. Set `availability_note` to say so, for example
   "New in Sutra 3.0.0 for iOS. On Android these arrive with 1.8.0, coming soon."
4. When the second app is live, follow "Both apps are live" and restore the note to
   "New in Sutra 3.0.0 for iOS and 1.8.0 for Android."

## Every time

1. When the app release merges, `support-repo` publishes new privacy policies. Copy both word for word into
   `content/policies/` and update the hashes and dates in `content/policies/sources.json`.
2. Build, run the checks and look at the pages, then merge with `--no-ff`.
3. Share the Poirot phrase pack only after both apps are live: older versions cannot import it.
