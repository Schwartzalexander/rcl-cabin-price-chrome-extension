# Store Description

Cruise Cabin Price & Sort makes Royal Caribbean and Celebrity Cruises search results easier to compare by adding practical cabin-level pricing, extra sorting, and optional USD to EUR conversion directly to the cruise search pages.

The official search results usually show an average price per person. That is useful, but it can make it harder to compare the real cost of a trip when you are browsing different itineraries, durations, or guest counts. This extension calculates the estimated total cabin price and the cabin price per night from the visible price information on the page, then displays those values next to each loaded cruise result.

The extension also adds an extra sorting panel so you can sort the currently loaded cruise cards by the numbers that are often most useful when comparing cruises: cabin price per night, total cabin price, cruise duration, and original order. If enabled in the settings, it can also show and sort by price per person per night.

For US pages, the extension can optionally convert visible USD prices to EUR. It uses Frankfurter's free ECB-based exchange rate API by default, caches the rate, shows the active rate or lookup error in the popup, and allows entering a manual USD/EUR rate as a fallback. Original USD prices remain available as hover tooltips.

Key features:

- Supports Royal Caribbean and Celebrity Cruises search result pages.
- Adds an estimated total price per cabin to each cruise card.
- Adds an estimated cabin price per night.
- Optionally shows price per person per night.
- Adds extra sorting options for loaded cruise cards.
- Can sort by cabin price per night, total cabin price, cruise duration, or original order.
- Includes buttons to load more results and re-apply sorting after additional cruises are loaded.
- Automatically reads the guest count from the page when available.
- Allows a manual guest count when the page does not show occupancy clearly.
- Optionally converts visible US dollar prices to euros on supported US pages.
- Shows original USD prices as hover tooltips after conversion.
- Supports automatic exchange rate lookup and manual exchange rate entry.
- Stores preferences locally using browser sync storage.

Important notes:

- The extension calculates values from prices already shown on the cruise line website.
- Promotions, taxes, fees, and included discounts are handled only insofar as they are already reflected in the visible price on the page.
- Final booking prices can still change depending on sail date, cabin category, availability, discounts, taxes, fees, and booking flow details.
- Sorting only applies to cruise cards that are currently loaded in the page. Use the extension's load controls or the website's own loading controls to load more results before sorting all visible cruises.
- USD to EUR conversion uses an exchange rate estimate. Final charged currency and final booking prices are determined by the cruise line.

Privacy:

This extension does not collect, transmit, or sell personal data. It reads visible cruise result information from supported cruise search pages in order to calculate and display additional prices. Settings such as manual guest count, display preferences, and manual exchange rate are saved with Chrome storage. When automatic USD/EUR conversion is enabled, the extension requests the current exchange rate from Frankfurter's public API.
