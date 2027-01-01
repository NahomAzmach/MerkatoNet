/** English-only labels for manager and buyer screens. */
export const strings = {
  process: { washed: "Washed", natural: "Natural", honey: "Honey" } as Record<string, string>,
  size: { micro: "Micro", small: "Small", medium: "Medium", large: "Large" } as Record<string, string>,
  category: {
    cooperative_registration: "Cooperative or company registration", land_use: "Land use rights", export_licence: "Export licence",
    labour_environment: "Labour and environment", tax_trade: "Tax and trade", other: "Other",
  } as Record<string, string>,
  check: {
    empty: "The lot is empty.",
    plots_not_cleared: "These plots are no longer cleared. Send evidence for them, or move the whole lot to Lot B.",
    deliveries_without_plot: "These deliveries have no mapped plot.",
    consent_missing: "These farmers' consent isn't recorded. Record it under Farmers.",
    yield_implausible: "More cherry than the land usually grows. Ask where it came from.",
    area_unknown: "Plot size isn't known, so the amount can't be checked.",
    also_at_another_station: "Also registered at another station this season.",
    overlapping_plots: "Overlaps another plot.",
    shape_changed: "The boundary crossed itself and was repaired. Check that the shape still matches the farm.",
    possible_canopy_thinning: "Lost more green than the surroundings since 2020. Look at the satellite images.",
    local_screen_only: "Screened with public forest maps, not FAO Whisp. The buyer will need a Whisp result.",
    imagery_not_ready: "Satellite images aren't in yet. Seal later to include them.",
    no_legality_documents: "No legality documents uploaded. Buyers need them next to the plot evidence.",
  } as Record<string, string>,
  action: {
    "station.created": "Station created", "station.updated": "Station details changed", "team.invited": "Person invited", "team.telegram_linked": "Telegram linked", "team.code_issued": "New code issued", "team.removed": "Person removed",
    "farmer.added": "Farmer added", "farmer.consent_recorded": "Consent recorded", "farmer.personal_data_erased": "Personal data erased",
    "plots.imported": "Plot list imported", "plot.mapped": "Plot mapped", "plot.screened": "Plot checked", "plot.location_changed": "Location changed", "plot.removed": "Plot removed",
    "plot.appealed": "Appeal filed", "plot.quarantined": "Kept out of Lot A", "plot.decision_reset": "Decision withdrawn", "roster.carried_forward": "Plots brought forward",
    "evidence.requested": "Evidence requested", "evidence.submitted": "Evidence sent", "evidence.statement_edited": "Statement edited", "evidence.approve": "Cleared by review", "evidence.ask_again": "Better evidence requested", "evidence.quarantine": "Kept out after review",
    "delivery.recorded": "Delivery recorded", "delivery.moved": "Held delivery poured", "lot.opened": "Lot opened", "lot.sealed": "Lot sealed", "lot.downgraded": "Lot moved to B", "lot.listed": "Lot listed", "lot.withdrawn": "Listing withdrawn",
    "offer.accepted": "Offer accepted", "offer.declined": "Offer declined", "document.added": "Document added", "document.removed": "Document removed",
  } as Record<string, string>,
};
