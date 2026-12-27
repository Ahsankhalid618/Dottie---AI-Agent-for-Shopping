// Works out the shopper's country and currency from the browser's own settings. No outside service is asked.
const MONEY = Object.fromEntries("AED:AE,AFN:AF,ALL:AL,AMD:AM,AOA:AO,ARS:AR,AUD:AU,AZN:AZ,BAM:BA,BBD:BB,BDT:BD,BHD:BH,BIF:BI,BND:BN,BOB:BO,BRL:BR,BSD:BS,BTN:BT,BWP:BW,BZD:BZ,CAD:CA,CDF:CD,CHF:CH LI,CLP:CL,CNY:CN,COP:CO,CRC:CR,CZK:CZ,DJF:DJ,DKK:DK,DOP:DO,DZD:DZ,EGP:EG,ETB:ET,EUR:AD AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MC ME MT NL PT SI SK SM XK,FJD:FJ,GBP:GB,GEL:GE,GHS:GH,GMD:GM,GNF:GN,GTQ:GT,GYD:GY,HKD:HK,HNL:HN,HTG:HT,HUF:HU,IDR:ID,ILS:IL PS,INR:IN,IQD:IQ,ISK:IS,JMD:JM,JOD:JO,JPY:JP,KES:KE,KGS:KG,KHR:KH,KMF:KM,KRW:KR,KWD:KW,KZT:KZ,LAK:LA,LBP:LB,LKR:LK,LSL:LS,LYD:LY,MAD:MA,MDL:MD,MGA:MG,MKD:MK,MNT:MN,MOP:MO,MUR:MU,MVR:MV,MWK:MW,MXN:MX,MYR:MY,MZN:MZ,NAD:NA,NGN:NG,NIO:NI,NOK:NO,NPR:NP,NZD:NZ,OMR:OM,PEN:PE,PGK:PG,PHP:PH,PKR:PK,PLN:PL,PYG:PY,QAR:QA,RON:RO,RSD:RS,RWF:RW,SAR:SA,SEK:SE,SGD:SG,THB:TH,TND:TN,TRY:TR,TTD:TT,TWD:TW,TZS:TZ,UAH:UA,UGX:UG,USD:US EC SV PA PR,UYU:UY,UZS:UZ,VND:VN,XAF:CM GA CG,XCD:AG DM GD LC,XOF:SN CI BJ BF ML TG,ZAR:ZA,ZMW:ZM".split(",").flatMap((x) => { const [money, list] = x.split(":"); return list.split(" ").map((c) => [c, money]); }));
const nameOf = (code) => new Intl.DisplayNames("en", { type: "region" }).of(code);
const PLACES = Object.keys(MONEY).map((code) => [code, nameOf(code)]).sort((a, b) => a[1].localeCompare(b[1]));
/** The time zone says where the computer is. The language is only a fallback: many people outside the US use US English. */
const HERE = (() => {
  try { const zone = Intl.DateTimeFormat().resolvedOptions().timeZone; for (const c of Object.keys(MONEY)) { const l = new Intl.Locale(`und-${c}`); if ((l.getTimeZones?.() ?? l.timeZones ?? []).includes(zone)) return c; } } catch { /* use the language */ }
  try { const c = new Intl.Locale(navigator.language).region; if (MONEY[c]) return c; } catch { /* use the default */ }
  return "US";
})();
