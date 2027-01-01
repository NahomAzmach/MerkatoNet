import type { Lang } from "./domain";

/**
 * Everything the bot says, in the three languages side by side.
 * The Amharic and Afaan Oromo here need a check by a native speaker who knows coffee
 * before real farmers rely on them: see README, "Before real use".
 */
type T = Record<Lang, string>;

export const MESSAGES = {
  welcome: {
    en: "Welcome to MerkatoNet. I help your washing station keep EU-ready coffee apart from coffee that still needs checking.",
    am: "ወደ መርካቶኔት እንኳን ደህና መጡ። ለአውሮፓ ገበያ ዝግጁ የሆነውን ቡና ገና ማጣራት ከሚያስፈልገው ቡና ለይተው እንዲይዙ እረዳለሁ።",
    om: "Gara MerkatoNet baga nagaan dhuftan. Buna gabaa Awurooppaaf qophaa'e buna ammallee qoratamuu qabu irraa akka addaan baaftan isin gargaara.",
  },
  invite_needed: {
    en: "Send the invite code your station manager gave you.",
    am: "የጣቢያው ሥራ አስኪያጅ የሰጡዎትን የግብዣ ኮድ ይላኩ።",
    om: "Koodii afeerraa hoogganaan buufataa isiniif kenne ergaa.",
  },
  invite_bad: {
    en: "That code doesn't work. Check it with your station manager.",
    am: "ይህ ኮድ አይሰራም። ከጣቢያው ሥራ አስኪያጅ ጋር ያረጋግጡ።",
    om: "Koodiin kun hin hojjetu. Hoogganaa buufataa waliin mirkaneessaa.",
  },
  linked: { en: "You're connected to {station}.", am: "ከ{station} ጋር ተገናኝተዋል።", om: "{station} waliin walqunnamtaniittu." },
  pick_lang: { en: "Choose your language.", am: "ቋንቋ ይምረጡ።", om: "Afaan keessan filadhaa." },
  menu: { en: "What do you want to do?", am: "ምን ማድረግ ይፈልጋሉ?", om: "Maal gochuu barbaaddu?" },
  not_understood: {
    en: "I didn't understand that. Choose one of these.", am: "አልገባኝም። ከእነዚህ አንዱን ይምረጡ።", om: "Sun naaf hin galle. Kanneen keessaa tokko filadhaa.",
  },

  btn_deliver: { en: "Record a delivery", am: "ርክክብ መዝግብ", om: "Dhiyeessii galmeessi" },
  btn_map: { en: "Map a plot", am: "ማሳ በካርታ መዝግብ", om: "Maasii kaartaa irra kaa'i" },
  btn_upload: { en: "Upload a plot list", am: "የማሳ ዝርዝር ላክ", om: "Tarree maasii ergi" },
  btn_evidence: { en: "Send evidence", am: "ማስረጃ ላክ", om: "Ragaa ergi" },
  btn_hold: { en: "Held coffee", am: "የተያዘ ቡና", om: "Buna qabame" },
  btn_status: { en: "Station map", am: "የጣቢያው ካርታ", om: "Kaartaa buufataa" },
  btn_review: { en: "Review evidence", am: "ማስረጃ ገምግም", om: "Ragaa gamaaggami" },
  btn_lang: { en: "Language", am: "ቋንቋ", om: "Afaan" },
  btn_cancel: { en: "Cancel", am: "ሰርዝ", om: "Haqi" },
  btn_menu: { en: "Menu", am: "ማውጫ", om: "Baafata" },
  btn_yes: { en: "Yes", am: "አዎ", om: "Eeyyee" },
  btn_no: { en: "No", am: "አይ", om: "Lakki" },
  btn_unsure: { en: "Not sure", am: "እርግጠኛ አይደለሁም", om: "Hin beeku" },
  btn_skip: { en: "Skip", am: "ዝለል", om: "Irra darbi" },
  btn_save: { en: "Save", am: "አስቀምጥ", om: "Olkaa'i" },
  btn_done: { en: "Done, close the boundary", am: "ጨርሻለሁ፣ ድንበሩን ዝጋ", om: "Xumureera, daangaa cufi" },
  btn_new_farmer: { en: "New farmer", am: "አዲስ አርሶ አደር", om: "Qonnaan bulaa haaraa" },
  btn_all_plots: { en: "From all plots", am: "ከሁሉም ማሳዎች", om: "Maasii hunda irraa" },
  btn_to_a: { en: "D-{id}: moved to Lot A", am: "D-{id}: ወደ ሎት A ተዛውሯል", om: "D-{id}: gara Looti A darbeera" },
  btn_to_b: { en: "D-{id}: moved to Lot B", am: "D-{id}: ወደ ሎት B ተዛውሯል", om: "D-{id}: gara Looti B darbeera" },
  btn_appeal: { en: "Ask for a person to decide", am: "ሰው እንዲወስን ጠይቅ", om: "Akka namni murteessu gaafadhu" },
  btn_approve: { en: "Clear this plot", am: "ማሳውን አጽድቅ", om: "Maasii kana mirkaneessi" },
  btn_ask_again: { en: "Ask for better evidence", am: "የተሻለ ማስረጃ ጠይቅ", om: "Ragaa fooyya'aa gaafadhu" },
  btn_quarantine: { en: "Keep out of Lot A", am: "ከሎት A አግድ", om: "Looti A irraa dhorki" },

  ask_farmer: {
    en: "Whose coffee? Send the farmer code, for example F-0012.", am: "የማን ቡና ነው? የአርሶ አደሩን ኮድ ይላኩ፣ ለምሳሌ F-0012።", om: "Buna eenyuuti? Koodii qonnaan bulaa ergaa, fakkeenyaaf F-0012.",
  },
  farmer_unknown: {
    en: "There is no farmer {code} on this station's list. Check the code or add a new farmer.",
    am: "በዚህ ጣቢያ ዝርዝር ውስጥ {code} የሚባል አርሶ አደር የለም። ኮዱን ያረጋግጡ ወይም አዲስ አርሶ አደር ይመዝግቡ።",
    om: "Tarree buufata kanaa irra qonnaan bulaan {code} hin jiru. Koodicha mirkaneessaa yookiin qonnaan bulaa haaraa galmeessaa.",
  },
  ask_consent: {
    en: "Read this to the farmer: “We will keep your farm's location and your deliveries, and show them to the buyer of this coffee. We may keep your name and phone at this station. You can ask us to remove your name and phone at any time.” Does the farmer agree?",
    am: "ይህን ለአርሶ አደሩ ያንብቡ፦ “የማሳዎን ቦታና ያስረከቡትን ቡና መዝግበን እንይዛለን፤ ለዚህ ቡና ገዢም እናሳያለን። ስምዎንና ስልክዎን በዚህ ጣቢያ ልንይዝ እንችላለን። ስምዎና ስልክዎ እንዲሰረዝ በማንኛውም ጊዜ መጠየቅ ይችላሉ።” አርሶ አደሩ ይስማማሉ?",
    om: "Kana qonnaan bulaaf dubbisaa: “Bakka maasii keessanii fi buna dhiyeessitan galmeessinee ni qabanna, bitaa buna kanaattis ni agarsiifna. Maqaa fi bilbila keessan buufata kana keessatti qabachuu dandeenya. Maqaa fi bilbilli keessan akka haqamu yeroo barbaaddanitti gaafachuu dandeessu.” Qonnaan bulaan ni waliigaluu?",
  },
  consent_no: {
    en: "Without agreement I can't register this farmer. Their coffee can't go into an EU lot.",
    am: "ያለ ስምምነት ይህን አርሶ አደር መመዝገብ አልችልም። ቡናቸው ወደ አውሮፓ ሎት መግባት አይችልም።",
    om: "Waliigaltee malee qonnaan bulaa kana galmeessuu hin danda'u. Bunni isaanii looti Awurooppaa seenuu hin danda'u.",
  },
  ask_name: { en: "Send the farmer's name, or skip.", am: "የአርሶ አደሩን ስም ይላኩ ወይም ይዝለሉ።", om: "Maqaa qonnaan bulaa ergaa yookiin irra darbaa." },
  farmer_added: { en: "Added. The farmer's code is {code}.", am: "ተመዝግቧል። የአርሶ አደሩ ኮድ {code} ነው።", om: "Galmaa'eera. Koodiin qonnaan bulaa {code} dha." },
  ask_kg: { en: "How many kilograms of cherry from {code}?", am: "ከ{code} ስንት ኪሎ ግራም እሸት ቡና?", om: "{code} irraa buna diimaa kiiloo meeqa?" },
  bad_kg: { en: "Send only the weight in kilograms, for example 120.", am: "ክብደቱን በኪሎ ግራም ብቻ ይላኩ፣ ለምሳሌ 120።", om: "Ulfaatina kiiloodhaan qofa ergaa, fakkeenyaaf 120." },
  ask_which: { en: "Which plot was this picked from?", am: "ይህ ከየትኛው ማሳ ተለቀመ?", om: "Kun maasii kam irraa funaaname?" },
  confirm_delivery: { en: "{code}, {kg} kg, from {plots}. Save it?", am: "{code}፣ {kg} ኪ.ግ፣ ከ{plots}። ይቀመጥ?", om: "{code}, kg {kg}, {plots} irraa. Olkaa'amuu?" },
  no_plots: { en: "no mapped plot", am: "ካርታ ላይ ያልተመዘገበ ማሳ", om: "maasii kaartaa irra hin jirre" },

  result_A: {
    en: "✅ LOT A. Pour {kg} kg from {code} into Lot A ({lot}).", am: "✅ ሎት A። ከ{code} የመጣውን {kg} ኪ.ግ ወደ ሎት A ({lot}) ያስገቡ።", om: "✅ LOOTI A. Kg {kg} kan {code} gara Looti A ({lot}) naqaa.",
  },
  result_HOLD: {
    en: "✋ HOLD. Keep {kg} kg from {code} on its own. Do not mix it. Tag it D-{id}.",
    am: "✋ ይያዝ። ከ{code} የመጣውን {kg} ኪ.ግ ለብቻው ያስቀምጡ። አይቀላቅሉ። D-{id} የሚል ምልክት ያድርጉበት።",
    om: "✋ QABAA. Kg {kg} kan {code} kophaatti kaa'aa. Hin makinaa. Mallattoo D-{id} itti godhaa.",
  },
  result_B: {
    en: "⛔ LOT B. Put {kg} kg from {code} into Lot B ({lot}), for domestic or non-EU sale. Never into Lot A.",
    am: "⛔ ሎት B። ከ{code} የመጣውን {kg} ኪ.ግ ወደ ሎት B ({lot}) ያስገቡ፣ ለአገር ውስጥ ወይም ከአውሮፓ ውጭ ገበያ። ወደ ሎት A በፍጹም አያስገቡ።",
    om: "⛔ LOOTI B. Kg {kg} kan {code} gara Looti B ({lot}) naqaa, gabaa biyya keessaa yookiin Awurooppaan alaa. Gonkumaa gara Looti A hin naqinaa.",
  },
  why: { en: "Why: {reason}", am: "ምክንያት፦ {reason}", om: "Sababa: {reason}" },
  slip: { en: "Slip: {url}", am: "ደረሰኝ፦ {url}", om: "Nagahee: {url}" },

  state_cleared: { en: "the forest maps show no problem", am: "የደን ካርታዎች ችግር አያሳዩም", om: "kaartaan bosonaa rakkoo hin agarsiisu" },
  state_cleared_by_review: { en: "the manager checked the evidence and cleared it", am: "ሥራ አስኪያጁ ማስረጃውን አይተው አጽድቀዋል", om: "hoogganaan ragaa ilaalanii mirkaneessaniiru" },
  state_unmapped: { en: "this farmer has no mapped plot", am: "አርሶ አደሩ በካርታ የተመዘገበ ማሳ የላቸውም", om: "qonnaan bulaan kun maasii kaartaa irra galmaa'e hin qabu" },
  state_checking: { en: "the plot is still being checked", am: "ማሳው ገና እየተጣራ ነው", om: "maasichi ammallee qoratamaa jira" },
  state_check_failed: { en: "the check didn't finish and has to be run again", am: "ማጣራቱ አልተጠናቀቀም፣ እንደገና መካሄድ አለበት", om: "qorannoon hin xumuramne, irra deebi'amuu qaba" },
  state_needs_evidence: { en: "the maps see trees and can't tell if it is shade coffee; a photo and a voice note are needed", am: "ካርታው ዛፎችን ያያል፣ የጥላ ቡና መሆኑን ግን መለየት አይችልም፤ ፎቶና የድምጽ መልዕክት ያስፈልጋል", om: "kaartaan muka ni arga, garuu buna gaaddisa jalaa ta'uu adda baasuu hin danda'u; suuraa fi ergaan sagalee barbaachisa" },
  state_evidence_submitted: { en: "the evidence is waiting for the manager", am: "ማስረጃው የሥራ አስኪያጁን ውሳኔ እየጠበቀ ነው", om: "ragaan murtoo hoogganaa eegaa jira" },
  state_flagged: { en: "satellites show trees were lost here after 2020", am: "ሳተላይት ከ2020 (እ.ኤ.አ.) በኋላ እዚህ ዛፎች እንደጠፉ ያሳያል", om: "saatalaayitiin bara 2020 booda asitti mukkeen akka badan agarsiisa" },
  state_quarantined: { en: "the manager is keeping this plot out of Lot A", am: "ሥራ አስኪያጁ ይህን ማሳ ከሎት A አግደዋል", om: "hoogganaan maasii kana Looti A irraa dhorkaniiru" },
  state_under_appeal: { en: "the farmer has asked for a person to decide", am: "አርሶ አደሩ ሰው እንዲወስን ጠይቀዋል", om: "qonnaan bulaan akka namni murteessu gaafataniiru" },
  state_fix_geometry: { en: "the plot needs a better location or a walked boundary", am: "ማሳው ትክክለኛ ቦታ ወይም በእግር የተለካ ድንበር ያስፈልገዋል", om: "maasichi bakka sirrii yookiin daangaa miilaan safarame barbaada" },

  warn_yield_implausible: { en: "⚠️ This is more cherry than these plots can usually grow. Check where it came from.", am: "⚠️ ይህ ማሳዎቹ በተለምዶ ከሚያመርቱት በላይ ነው። ከየት እንደመጣ ያረጋግጡ።", om: "⚠️ Kun kan maasiiwwan kun yeroo baay'ee oomishan caala. Eessaa akka dhufe mirkaneessaa." },
  warn_area_unknown: { en: "The plot size is not known, so I can't check the amount.", am: "የማሳው ስፋት ስለማይታወቅ መጠኑን ማረጋገጥ አልችልም።", om: "Bal'inni maasichaa hin beekamu, kanaaf hamma isaa mirkaneessuu hin danda'u." },
  warn_consent_missing: { en: "⚠️ This farmer's agreement is not recorded. The lot can't be sealed without it.", am: "⚠️ የአርሶ አደሩ ስምምነት አልተመዘገበም። ያለእሱ ሎቱ ሊታሸግ አይችልም።", om: "⚠️ Waliigalteen qonnaan bulaa kanaa hin galmoofne. Isa malee lootichi cufamuu hin danda'u." },

  ask_pin: {
    en: "Stand in the middle of the plot of {code} and send your location (📎 → Location).",
    am: "በ{code} ማሳ መሃል ቆመው ያሉበትን ቦታ ይላኩ (📎 → Location)።", om: "Walakkaa maasii {code} dhaabbadhaatii bakka jirtan ergaa (📎 → Location).",
  },
  ask_area: {
    en: "How many hectares is the plot? For example 0.5", am: "ማሳው ስንት ሄክታር ነው? ለምሳሌ 0.5", om: "Maasichi hektaara meeqa? Fakkeenyaaf 0.5",
  },
  bad_area: { en: "Send only the size in hectares, for example 0.5", am: "ስፋቱን በሄክታር ብቻ ይላኩ፣ ለምሳሌ 0.5", om: "Bal'ina hektaaraan qofa ergaa, fakkeenyaaf 0.5" },
  need_boundary: {
    en: "Plots over 4 hectares need their boundary. Walk around the plot and send your location at every corner.",
    am: "ከ4 ሄክታር በላይ የሆነ ማሳ ድንበሩ ያስፈልጋል። ማሳውን እየዞሩ በእያንዳንዱ ጥግ ላይ ያሉበትን ቦታ ይላኩ።",
    om: "Maasiin hektaara 4 ol ta'e daangaa isaa barbaada. Maasicha naannofaatii golee hunda irratti bakka jirtan ergaa.",
  },
  corner_added: { en: "Corner {n} saved. Send the next corner.", am: "ጥግ {n} ተቀምጧል። ቀጣዩን ጥግ ይላኩ።", om: "Goleen {n} olkaa'ameera. Golee itti aanu ergaa." },
  plot_saved: { en: "Plot {label} is saved. I'm checking it against satellite maps and will tell you the result.", am: "ማሳ {label} ተቀምጧል። ከሳተላይት ካርታዎች ጋር እያጣራሁት ነው፤ ውጤቱን እነግርዎታለሁ።", om: "Maasiin {label} olkaa'ameera. Kaartaa saatalaayitii waliin qorachaa jira; bu'aa isaa isinitti hima." },

  ask_file: {
    en: "Send the file you have: Excel, CSV, KML or GeoJSON. It doesn't need to be tidy.", am: "ያለዎትን ፋይል ይላኩ፦ Excel፣ CSV፣ KML ወይም GeoJSON። የተስተካከለ መሆን የለበትም።", om: "Faayila qabdan ergaa: Excel, CSV, KML yookiin GeoJSON. Qindaa'aa ta'uu hin qabu.",
  },
  ask_import_consent: {
    en: "Have the farmers on this list agreed that you keep their details and share plot locations with buyers?",
    am: "በዚህ ዝርዝር ያሉ አርሶ አደሮች መረጃቸው እንዲያዝና የማሳቸው ቦታ ለገዢዎች እንዲታይ ተስማምተዋል?",
    om: "Qonnaan bultoonni tarree kana irra jiran odeeffannoon isaanii akka qabamuu fi bakki maasii isaanii bitattootatti akka agarsiifamu waliigalaniiruu?",
  },
  ask_zone: {
    en: "These coordinates are in metres (UTM). Which zone? Sidama, Gedeo, Guji, Jimma and Yirgacheffe are in 37.",
    am: "እነዚህ መጋጠሚያዎች በሜትር (UTM) ናቸው። የትኛው ዞን? ሲዳማ፣ ጌዴኦ፣ ጉጂ፣ ጅማና ይርጋጨፌ በ37 ውስጥ ናቸው።",
    om: "Kun meetiraan (UTM) dha. Zoonii kam? Sidaamaa, Gede'oo, Gujii, Jimmaa fi Yirgaacaffeen 37 keessa jiru.",
  },
  import_done: {
    en: "{n} plots saved, {fixed} repaired, {rejected} couldn't be used. I'm checking them against satellite maps now.",
    am: "{n} ማሳዎች ተቀምጠዋል፣ {fixed} ተስተካክለዋል፣ {rejected} ጥቅም ላይ ሊውሉ አልቻሉም። አሁን ከሳተላይት ካርታዎች ጋር እያጣራኋቸው ነው።",
    om: "Maasiiwwan {n} olkaa'amaniiru, {fixed} sirreeffamaniiru, {rejected} itti fayyadamuun hin danda'amne. Amma kaartaa saatalaayitii waliin qorachaan jira.",
  },
  rejected_row: { en: "• {ref}: {why}", am: "• {ref}: {why}", om: "• {ref}: {why}" },

  results: {
    en: "Check finished. Lot A: {a}. Need evidence: {hold}. Lot B: {b}.", am: "ማጣራቱ ተጠናቋል። ሎት A፦ {a}። ማስረጃ የሚያስፈልጋቸው፦ {hold}። ሎት B፦ {b}።", om: "Qorannoon xumurameera. Looti A: {a}. Ragaa kan barbaadan: {hold}. Looti B: {b}.",
  },
  evidence_none: { en: "No plot needs evidence right now.", am: "አሁን ማስረጃ የሚያስፈልገው ማሳ የለም።", om: "Ammaaf maasiin ragaa barbaadu hin jiru." },
  fix_pick: { en: "These plots need a better location. Which one will you map again?", am: "እነዚህ ማሳዎች የተሻለ ቦታ ያስፈልጋቸዋል። የትኛውን እንደገና ይመዘግባሉ?", om: "Maasiiwwan kun bakka fooyya'aa barbaadu. Isa kam irra deebitanii galmeessitu?" },
  evidence_pick: { en: "These plots need evidence. Which one are you at?", am: "እነዚህ ማሳዎች ማስረጃ ያስፈልጋቸዋል። በየትኛው ላይ ነዎት?", om: "Maasiiwwan kun ragaa barbaadu. Isa kam irra jirtu?" },
  ask_photo: {
    en: "Plot {label}. Take a photo that shows the coffee trees and the shade trees above them, and send it. To keep the time and place inside the photo, send it as a File.",
    am: "ማሳ {label}። የቡና ዛፎቹንና ከላያቸው ያሉትን የጥላ ዛፎች የሚያሳይ ፎቶ አንስተው ይላኩ። ሰዓቱና ቦታው በፎቶው ውስጥ እንዲቀመጥ እንደ ፋይል (File) ይላኩት።",
    om: "Maasii {label}. Suuraa muka bunaa fi muka gaaddisaa isaan gubbaa jiru agarsiisu kaasaatii ergaa. Yeroo fi bakki suuraa keessa akka turu, akka Faayilaatti (File) ergaa.",
  },
  photo_no_place: { en: "This photo carries no location. I'll note that for the reviewer.", am: "ይህ ፎቶ የቦታ መረጃ የለውም። ለገምጋሚው እመዘግባለሁ።", om: "Suuraan kun odeeffannoo bakkaa hin qabu. Gamaaggamaaf nan galmeessa." },
  ask_voice: {
    en: "Now record a voice note with the farmer. Ask: How long has coffee grown here? Have shade or forest trees been cut since 2021? Who gave you the right to use this land?",
    am: "አሁን ከአርሶ አደሩ ጋር የድምጽ መልዕክት ይቅዱ። ይጠይቁ፦ ቡና እዚህ ከመቼ ጀምሮ አለ? ከ2013 ዓ.ም. ወዲህ የጥላ ወይም የደን ዛፎች ተቆርጠዋል? መሬቱን የመጠቀም መብት እንዴት አገኙ?",
    om: "Amma qonnaan bulaa waliin ergaa sagalee waraabaa. Gaafadhaa: Bunni asitti yoom irraa kaasee jira? Bara 2021 as mukni gaaddisaa yookiin bosonaa murameeraa? Mirga lafa kana fayyadamuu akkamitti argattan?",
  },
  voice_or_text: { en: "Send a voice note, or write what the farmer said.", am: "የድምጽ መልዕክት ይላኩ ወይም አርሶ አደሩ ያሉትን ይጻፉ።", om: "Ergaa sagalee ergaa, yookiin waan qonnaan bulaan jedhe barreessaa." },
  q_before: { en: "1 of 3. Was coffee already growing on this plot before 2021?", am: "1 ከ3። ከ2013 ዓ.ም. ጥር በፊት በዚህ ማሳ ላይ ቡና ነበር?", om: "1/3. Bara 2021 dura maasii kana irra bunni jiraa?" },
  q_cut: { en: "2 of 3. Have shade or forest trees been cut on this plot since 2021?", am: "2 ከ3። ከ2013 ዓ.ም. ጥር ወዲህ በዚህ ማሳ ላይ የጥላ ወይም የደን ዛፎች ተቆርጠዋል?", om: "2/3. Bara 2021 as maasii kana irraa mukni gaaddisaa yookiin bosonaa murameeraa?" },
  q_right: { en: "3 of 3. Does the farmer hold a land certificate, or does the kebele recognise their right to this land?", am: "3 ከ3። አርሶ አደሩ የመሬት ደብተር አላቸው ወይስ ቀበሌው የመጠቀም መብታቸውን ያውቃል?", om: "3/3. Qonnaan bulaan ragaa lafaa qabuu, yookiin gandi mirga isaanii ni beekaa?" },
  evidence_sent: { en: "Thank you. The manager will look at plot {label}.", am: "እናመሰግናለን። ሥራ አስኪያጁ ማሳ {label}ን ይመለከታሉ።", om: "Galatoomaa. Hoogganaan maasii {label} ni ilaalu." },

  hold_none: { en: "No coffee is on hold.", am: "የተያዘ ቡና የለም።", om: "Bunni qabame hin jiru." },
  hold_line: { en: "D-{id} · {code} · {kg} kg: {why}", am: "D-{id} · {code} · {kg} ኪ.ግ፦ {why}", om: "D-{id} · {code} · kg {kg}: {why}" },
  hold_help: { en: "Press a button only after the bag has really been moved.", am: "ከረጢቱ በትክክል ከተዛወረ በኋላ ብቻ ቁልፉን ይጫኑ።", om: "Qabduu kan tuqxan erga keeshaan dhugumaan sochoofamee booda qofa." },
  moved: { en: "Saved. D-{id} is now in {lot}.", am: "ተቀምጧል። D-{id} አሁን በ{lot} ውስጥ ነው።", om: "Olkaa'ameera. D-{id} amma {lot} keessa jira." },

  status_line: { en: "{station}, {season}\nLot A: {a} plots\nHold: {hold} plots\nLot B: {b} plots", am: "{station}፣ {season}\nሎት A፦ {a} ማሳ\nየተያዘ፦ {hold} ማሳ\nሎት B፦ {b} ማሳ", om: "{station}, {season}\nLooti A: maasii {a}\nQabame: maasii {hold}\nLooti B: maasii {b}" },
  status_empty: { en: "No plots are registered this season yet.", am: "በዚህ ወቅት እስካሁን የተመዘገበ ማሳ የለም።", om: "Waqtii kana maasiin galmaa'e ammallee hin jiru." },

  review_none: { en: "No evidence is waiting for you.", am: "የሚጠብቅዎ ማስረጃ የለም።", om: "Ragaan isin eegaa jiru hin jiru." },
  review_intro: { en: "Plot {label}, farmer {code}. {risk}\nCoffee before 2021: {q1}\nTrees cut since 2021: {q2}\nRight to the land: {q3}", am: "ማሳ {label}፣ አርሶ አደር {code}። {risk}\nከ2021 (እ.ኤ.አ.) በፊት ቡና፦ {q1}\nከ2021 ወዲህ የተቆረጠ ዛፍ፦ {q2}\nየመሬት መብት፦ {q3}", om: "Maasii {label}, qonnaan bulaa {code}. {risk}\nBara 2021 dura buna: {q1}\nBara 2021 as muka murame: {q2}\nMirga lafaa: {q3}" },
  review_statement: { en: "Statement: {text}", am: "ቃል፦ {text}", om: "Jecha: {text}" },
  review_thinning: { en: "⚠️ The satellite sees less green on this plot than in 2020, more than on the land around it.", am: "⚠️ ሳተላይቱ በዚህ ማሳ ላይ ከ2020 ያነሰ አረንጓዴ ያያል፣ ከአካባቢውም በላይ ቀንሷል።", om: "⚠️ Saatalaayitiin maasii kana irratti magariisa bara 2020 irra xiqqaa arga, naannoo isaa caalaas hir'ateera." },
  review_note: { en: "Write a short reason. The farmer and the buyer may read it.", am: "አጭር ምክንያት ይጻፉ። አርሶ አደሩና ገዢው ሊያነቡት ይችላሉ።", om: "Sababa gabaabaa barreessaa. Qonnaan bulaa fi bitaan dubbisuu danda'u." },
  review_saved: { en: "Decision saved for plot {label}: {state}.", am: "ለማሳ {label} ውሳኔው ተቀምጧል፦ {state}።", om: "Murtoon maasii {label} olkaa'ameera: {state}." },
  evidence_rejected: { en: "The manager needs better evidence for plot {label}: {note}", am: "ለማሳ {label} ሥራ አስኪያጁ የተሻለ ማስረጃ ይፈልጋሉ፦ {note}", om: "Maasii {label}f hoogganaan ragaa fooyya'aa barbaadu: {note}" },

  appeal_pick: { en: "These plots are kept out of Lot A. If the farmer disagrees, ask for a person to decide.", am: "እነዚህ ማሳዎች ከሎት A ታግደዋል። አርሶ አደሩ ካልተስማሙ ሰው እንዲወስን ይጠይቁ።", om: "Maasiiwwan kun Looti A irraa dhorkamaniiru. Qonnaan bulaan yoo walii hin galle, akka namni murteessu gaafadhaa." },
  appeal_done: { en: "The manager will decide on plot {label}. Until then its coffee is held apart, not sent to Lot B. Send evidence now to help.", am: "ስለ ማሳ {label} ሥራ አስኪያጁ ይወስናሉ። እስከዚያ ቡናው ወደ ሎት B ሳይላክ ለብቻው ይያዛል። ለመርዳት አሁን ማስረጃ ይላኩ።", om: "Waa'ee maasii {label} hoogganaan ni murteessu. Hanga sanatti bunni isaa Looti B osoo hin ergamin kophaatti qabama. Gargaaruuf amma ragaa ergaa." },

  error: { en: "Something went wrong and nothing was saved. Try again in a minute.", am: "ችግር ተፈጥሯል፣ ምንም አልተቀመጠም። ከአንድ ደቂቃ በኋላ እንደገና ይሞክሩ።", om: "Rakkoon uumameera, homtuu hin olkaa'amne. Daqiiqaa tokko booda irra deebi'aa yaalaa." },
  sms_flagged: { en: "MerkatoNet: keep coffee from {labels} OUT of Lot A. Forest loss after 2020. Farmer can appeal.", am: "መርካቶኔት፦ ከ{labels} የመጣ ቡና ወደ ሎት A አያስገቡ። ከ2020 በኋላ የደን መጥፋት። አርሶ አደሩ ይግባኝ ማለት ይችላሉ።", om: "MerkatoNet: buna {labels} Looti A keessa HIN galchinaa. Bara 2020 booda bosonni badeera. Qonnaan bulaan ol iyyachuu danda'a." },
  lane_A: { en: "Lot A, EU-ready", am: "ሎት A፣ ለአውሮፓ ዝግጁ", om: "Looti A, Awurooppaaf qophaa'aa" },
  lane_HOLD: { en: "Hold", am: "የተያዘ", om: "Qabame" },
  lane_B: { en: "Lot B, domestic / non-EU", am: "ሎት B፣ አገር ውስጥ / ከአውሮፓ ውጭ", om: "Looti B, biyya keessaa / Awurooppaan ala" },
} satisfies Record<string, T>;

export type MessageKey = keyof typeof MESSAGES;

export function say(lang: Lang, key: MessageKey, vars: Record<string, string | number> = {}): string {
  return MESSAGES[key][lang].replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
}
export const sayReason = (lang: Lang, reason: string) => say(lang, `state_${reason}` as MessageKey);

/** An SMS in Ethiopic script holds only 70 characters per part, so the list is kept short. */
export function smsText(lang: Lang, labels: string[]): string {
  // Amharic gets 67 characters per message part, so a few short names and a count.
  const shown = labels.slice(0, 3).map((l) => l.slice(0, 16)).join(", ") + (labels.length > 3 ? ` +${labels.length - 3}` : "");
  return say(lang, "sms_flagged", { labels: shown });
}

/** Why a row in a plot list couldn't be used, or what about a plot needs attention. */
/** Refusals a clerk can run into at the scale, by error code. Anything else stays in English. */
const ERRORS: Record<string, { am: string; om: string }> = {
  gate_closed: { am: "ይህ ርክክብ ሎት A ውስጥ መግባት አይችልም፤ ሁሉም ማሳዎች አልጸደቁም።", om: "Dhiyeessiin kun Looti A seenuu hin danda'u: maasiin hundi hin mirkanoofne." },
  already_pooled: { am: "ይህ ርክክብ አስቀድሞ ሎት ውስጥ ገብቷል፤ መዛወር አይችልም።", om: "Dhiyeessiin kun dursee looti seeneera, darbuu hin danda'u." },
  bad_weight: { am: "ከ1 እስከ 20,000 ኪ.ግ ክብደት ያስገቡ።", om: "Ulfaatina kg 1 hanga 20,000 galchi." },
  farmer_exists: { am: "ይህ የአርሶ አደር ኮድ አስቀድሞ ተመዝግቧል።", om: "Koodiin qonnaan bulaa kun dursee galmaa'eera." },
  too_few_corners: { am: "ድንበር ቢያንስ ሦስት የተለያዩ ማዕዘኖች ያስፈልጉታል።", om: "Daangaan yoo xiqqaate golee adda addaa sadii barbaada." },
  outside_ethiopia: { am: "ይህ ቦታ ከኢትዮጵያ ውጭ ነው።", om: "Bakki kun Itoophiyaan ala." },
  claimed_by_other_farmer: { am: "ይህ ማሳ በዚህ ወቅት በሌላ አርሶ አደር ስም ተመዝግቧል።", om: "Maasiin kun bara kana maqaa qonnaan bulaa biraatiin galmaa'eera." },
  geo_down: { am: "የካርታ አገልግሎቱ አይመልስም። ከአንድ ደቂቃ በኋላ እንደገና ይሞክሩ።", om: "Tajaajilli kaartaa hin deebisu. Daqiiqaa tokko booda irra deebi'ii yaali." },
  bad_photo: { am: "ይህ ፎቶ አይደለም።", om: "Kun suuraa miti." },
  bad_voice: { am: "ይህ የድምጽ ቅጂ አይደለም።", om: "Kun sagalee waraabame miti." },
  no_photo: { am: "የማሳውን ፎቶ ያክሉ።", om: "Suuraa maasichaa dabali." },
  no_statement: { am: "የድምጽ መልዕክት ያክሉ ወይም አርሶ አደሩ ያሉትን ይጻፉ።", om: "Ergaa sagalee dabali yookiin waan qonnaan bulaan jedhe barreessi." },
  not_requested: { am: "ለዚህ ማሳ ማስረጃ አልተጠየቀም።", om: "Maasii kanaaf ragaan hin gaafatamne." },
  note_required: { am: "ምክንያቱን በአጭሩ ይጻፉ።", om: "Sababa isaa gabaabsii barreessi." },
  manager_only: { am: "ይህን ማድረግ የሚችለው የጣቢያው ሥራ አስኪያጅ ብቻ ነው።", om: "Kana gochuu kan danda'u hoogganaa buufataa qofa." },
  signed_out: { am: "መጀመሪያ ይግቡ።", om: "Dura seeni." },
};
export const errorText = (lang: Lang, code: string | undefined, english: string) => (lang !== "en" && code && ERRORS[code]?.[lang]) || english;

export const ISSUES: Record<string, string> = {
  outside_ethiopia: "the location is outside Ethiopia",
  missing_coordinates: "no coordinates",
  unreadable_geometry: "the shape can't be read",
  too_few_corners: "fewer than three corners",
  too_many_vertices: "too many boundary points",
  unrepairable_shape: "the boundary can't be repaired",
  utm_zone_required: "the UTM zone is missing",
  in_sealed_lot: "already in a sealed lot, so its location can't change",
  claimed_by_other_farmer: "already registered to another farmer this season",
  polygon_required: "over 4 ha: needs a walked boundary, not a single point",
  low_precision_unusable: "coordinates are too rough (about 100 m or worse)",
  low_precision: "coordinates are only good to about 10 m",
  area_unknown: "area not given",
  area_mismatch: "the drawn area differs a lot from the stated area",
  very_small_check: "unusually small",
  very_large_check: "unusually large for a smallholder",
  shape_changed_check_boundary: "the boundary crossed itself; check the repaired shape",
  overlaps_other_plot: "overlaps another plot",
  also_at_another_station: "also registered at another station this season",
  no_farmer_code: "no farmer code in the list",
};
export const issueText = (i: string) => ISSUES[i] ?? (i.startsWith("duplicate_of_") ? `same location as ${i.slice(13).replace(/_/g, " ")}` : i.replace(/_/g, " "));

export const FIXES: Record<string, string> = {
  swapped_axes: "latitude and longitude were swapped",
  closed_ring: "open boundary closed",
  filled_holes: "holes filled",
  untangled_self_crossing: "self-crossing boundary repaired",
  repaired_shape: "invalid shape repaired",
  removed_duplicate_points: "repeated points removed",
  dropped_elevation: "elevation removed",
  split_multipart: "multi-part plot split",
  joined_vertices: "corner rows joined into a boundary",
  reprojected_utm36: "converted from UTM 36", reprojected_utm37: "converted from UTM 37", reprojected_utm38: "converted from UTM 38",
};
