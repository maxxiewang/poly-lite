// 从 sports_markets.json 提取，sport 字段值转为大写
export const SPORTS_MARKETS = [
  {
    "id": 1,
    "sport": "NCAAB",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/marchmadness.jpeg",
    "resolution": "https://www.ncaa.com/march-madness-live/bracket",
    "ordering": "home",
    "tags": "1,100149,100639",
    "series": "39",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 2,
    "sport": "EPL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/Repetitive-markets/premier+league.jpg",
    "resolution": "https://www.premierleague.com/",
    "ordering": "home",
    "tags": "1,82,306,100639,100350",
    "series": "10188",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 3,
    "sport": "LAL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/league-lal.png",
    "resolution": "https://www.laliga.com/en-GB",
    "ordering": "home",
    "tags": "1,780,100639,100350",
    "series": "10193",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 5,
    "sport": "IPL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/ipl-logo-mWgZFOEQvE23.jpg",
    "resolution": "https://www.iplt20.com/",
    "ordering": "home",
    "tags": "1,101977,100639,517,518",
    "series": "44",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 6,
    "sport": "WNBA",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/wnba-logo-PAR4befDAubM.png",
    "resolution": "https://www.wnba.com/",
    "ordering": "away",
    "tags": "1,100639,100254",
    "series": "10105",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 7,
    "sport": "BUN",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/league-bun.jpg",
    "resolution": "https://www.bundesliga.com/en/bundesliga",
    "ordering": "home",
    "tags": "1,1494,100639,100350",
    "series": "10194",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 8,
    "sport": "MLB",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/Repetitive-markets/MLB.jpg",
    "resolution": "https://www.mlb.com/",
    "ordering": "away",
    "tags": "1,100639,100381",
    "series": "3",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 9,
    "sport": "CFB",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/espn+college+football+logo.png",
    "resolution": "https://www.ncaa.com/",
    "ordering": "away",
    "tags": "1,100351,100639",
    "series": "10210",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 10,
    "sport": "NFL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/nfl.png",
    "resolution": "https://www.nfl.com/",
    "ordering": "away",
    "tags": "1,450,100639",
    "series": "10187",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 11,
    "sport": "FL1",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/league-fl1.png",
    "resolution": "https://ligue1.com/en",
    "ordering": "home",
    "tags": "1,100639,102070,100350",
    "series": "10195",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 12,
    "sport": "SEA",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/Serie-A-Logo.png",
    "resolution": "https://www.legaseriea.it/en",
    "ordering": "home",
    "tags": "1,100639,101962,100350",
    "series": "10203",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 13,
    "sport": "UCL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/champions-league-pic-QIUFsL8vaDdq.png",
    "resolution": "https://www.uefa.com/uefachampionsleague/",
    "ordering": "home",
    "tags": "1,100977,100639,1234,100350",
    "series": "10204",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 15,
    "sport": "AFC",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/afc.png",
    "resolution": "https://www.the-afc.com/en/home.html",
    "ordering": "home",
    "tags": "1,100639,100350,101680",
    "series": "10241",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 16,
    "sport": "OFC",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/ofc.png",
    "resolution": "https://www.oceaniafootball.com/",
    "ordering": "home",
    "tags": "1,100639,100350,102566",
    "series": "10294",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 17,
    "sport": "FIF",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/fif.png",
    "resolution": "https://www.fifa.com/en",
    "ordering": "home",
    "tags": "1,100639,100350,102539",
    "series": "10238",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 18,
    "sport": "ERE",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/ere.png",
    "resolution": "https://eredivisie.eu/competition/",
    "ordering": "home",
    "tags": "1,100639,100350,101735",
    "series": "10286",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 19,
    "sport": "ARG",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/arg.png",
    "resolution": "https://www.afa.com.ar/",
    "ordering": "home",
    "tags": "1,100639,100350,102561",
    "series": "10285",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 20,
    "sport": "ITC",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/itc.png",
    "resolution": "https://www.legaseriea.it/en/coppa-italia",
    "ordering": "home",
    "tags": "1,100639,100350,102008",
    "series": "10287",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 21,
    "sport": "MEX",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/mex.png",
    "resolution": "https://www.ligamx.net/",
    "ordering": "home",
    "tags": "1,100639,100350,102448",
    "series": "10290",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 22,
    "sport": "LCS",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/lcs.png",
    "resolution": "https://www.leaguescup.com/",
    "ordering": "home",
    "tags": "1,100639,100350,102449",
    "series": "10288",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 23,
    "sport": "LIB",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/lib.png",
    "resolution": "https://conmebollibertadores.com/",
    "ordering": "home",
    "tags": "1,100639,100350,102562",
    "series": "10289",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 24,
    "sport": "SUD",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/sud.png",
    "resolution": "https://conmebolsudamericana.com/",
    "ordering": "home",
    "tags": "1,100639,100350,102563",
    "series": "10291",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 25,
    "sport": "TUR",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/tur.png",
    "resolution": "https://tff.org/",
    "ordering": "home",
    "tags": "1,100639,100350,102564",
    "series": "10292",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 26,
    "sport": "CON",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/con.png",
    "resolution": "https://www.conmebol.com/",
    "ordering": "home",
    "tags": "1,100639,100350,100787",
    "series": "10246",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 27,
    "sport": "COF",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/cof.png",
    "resolution": "https://www.concacaf.com/",
    "ordering": "home",
    "tags": "1,100639,100350,101280",
    "series": "10244",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 28,
    "sport": "UEF",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/uef.png",
    "resolution": "https://www.uefa.com/",
    "ordering": "home",
    "tags": "1,100639,100350,102544",
    "series": "10243",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 29,
    "sport": "CAF",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/caf.png",
    "resolution": "https://www.cafonline.com/",
    "ordering": "home",
    "tags": "1,100639,100350,102540",
    "series": "10240",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 30,
    "sport": "RUS",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/rus.png",
    "resolution": "https://premierliga.ru",
    "ordering": "home",
    "tags": "1,100639,100350,102593",
    "series": "10306",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 31,
    "sport": "EFA",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/efa.png",
    "resolution": "https://www.thefa.com/competitions/thefacup",
    "ordering": "home",
    "tags": "1,100639,100350,102594",
    "series": "10307",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 32,
    "sport": "EFL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/efl.png",
    "resolution": "https://www.efl.com/",
    "ordering": "home",
    "tags": "1,100639,100350,102595",
    "series": "10230",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 34,
    "sport": "NBA",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/super+cool+basketball+in+red+and+blue+wow.png",
    "resolution": "https://www.nba.com/",
    "ordering": "away",
    "tags": "1,745,100639",
    "series": "10345",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 35,
    "sport": "NHL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/nhl.png",
    "resolution": "https://www.nhl.com/",
    "ordering": "away",
    "tags": "1,899,100639",
    "series": "10346",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 36,
    "sport": "UEL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/uel.png",
    "resolution": "https://www.uefa.com/uefaeuropaleague/",
    "ordering": "home",
    "tags": "1,100639,101787,100350",
    "series": "10209",
    "createdAt": "2025-11-07T21:03:43.835683Z"
  },
  {
    "id": 38,
    "sport": "DOTA2",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/dota-2-iamge-e93dd0923f.png",
    "resolution": "https://www.liquipedia.net/dota2/Main_Page",
    "ordering": "home",
    "tags": "1,64,102366,100639",
    "series": "10309",
    "createdAt": "2025-11-07T21:05:44.789306Z"
  },
  {
    "id": 39,
    "sport": "LOL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/league-of-legends-61a4f083a6.png",
    "resolution": "https://liquipedia.net/leagueoflegends/Main_Page",
    "ordering": "home",
    "tags": "1,64,65,100639",
    "series": "10311",
    "createdAt": "2025-11-07T21:06:11.103175Z"
  },
  {
    "id": 40,
    "sport": "VALORANT",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/valorant-logo-6fab741a16.png",
    "resolution": "https://liquipedia.net/valorant/Main_Page",
    "ordering": "home",
    "tags": "1,64,101672,100639",
    "series": "10369",
    "createdAt": "2025-11-07T21:06:39.167877Z"
  },
  {
    "id": 41,
    "sport": "ODI",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/icc-2a6f105be7.jpg",
    "resolution": "https://www.icc-cricket.com/fixtures-results",
    "ordering": "home",
    "tags": "1,517,100639,102815",
    "series": "10451",
    "createdAt": "2025-11-07T21:07:07.519361Z"
  },
  {
    "id": 42,
    "sport": "T20",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/icc-2a6f105be7.jpg",
    "resolution": "https://www.icc-cricket.com/fixtures-results",
    "ordering": "home",
    "tags": "1,517,100639,102810",
    "series": "10445",
    "createdAt": "2025-11-07T21:07:34.756933Z"
  },
  {
    "id": 37,
    "sport": "CS2",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/counter-strike-image-16c415c538.png",
    "resolution": "https://hltv.org",
    "ordering": "home",
    "tags": "1,64,100780,100639",
    "series": "10310",
    "createdAt": "2025-11-07T21:05:17.813558Z"
  },
  {
    "id": 43,
    "sport": "ABB",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/big-bash-league-f223934dac.png",
    "resolution": "https://www.bigbash.com.au/matches",
    "ordering": "home",
    "tags": "1,517,100639,102813",
    "series": "10449",
    "createdAt": "2025-11-07T21:08:02.648893Z"
  },
  {
    "id": 44,
    "sport": "CSA",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/cricket-south-africa-81c78b071d.png",
    "resolution": "https://www.icc-cricket.com/fixtures-results",
    "ordering": "home",
    "tags": "1,517,100639,102808",
    "series": "10446",
    "createdAt": "2025-11-07T21:08:30.375741Z"
  },
  {
    "id": 45,
    "sport": "ATP",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/atp-tour-b4390c4fb8.jpg",
    "resolution": "https://www.atptour.com/en/scores/current",
    "ordering": "home",
    "tags": "1,864,100639,101232",
    "series": "10365",
    "createdAt": "2025-11-07T21:08:59.561861Z"
  },
  {
    "id": 46,
    "sport": "WTA",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/wta-logo-41f331bdf1.png",
    "resolution": "https://www.wtatennis.com/scores",
    "ordering": "home",
    "tags": "1,864,100639,102123",
    "series": "10366",
    "createdAt": "2025-11-07T21:09:26.309189Z"
  },
  {
    "id": 33,
    "sport": "MLS",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/soccer-ball-d7941ac797.jpg",
    "resolution": "https://www.mls.com/",
    "ordering": "home",
    "tags": "1,100639,100350,100100",
    "series": "10189",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 47,
    "sport": "CWBB",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/ncaa-c14995df96.png",
    "resolution": "https://www.ncaa.com/sports/basketball-women/d1",
    "ordering": "home",
    "tags": "1,28,100639,102003",
    "series": "10471",
    "createdAt": "2025-11-07T21:09:54.771154Z"
  },
  {
    "id": 48,
    "sport": "MMA",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/ufc.png",
    "resolution": "https://www.ufc.com/",
    "ordering": "home",
    "tags": "1,100639",
    "series": "10500",
    "createdAt": "2025-11-07T21:10:21.566359Z"
  },
  {
    "id": 49,
    "sport": "CDR",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/copa-del-ray-c8d5e1b076.png",
    "resolution": "https://www.laliga.com/en-GB/copa-del-rey",
    "ordering": "home",
    "tags": "1,100639,100350,101783",
    "series": "10316",
    "createdAt": "2025-11-07T21:10:49.319098Z"
  },
  {
    "id": 50,
    "sport": "MLBB",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/mlbb-3bb0ab78e7.jpg",
    "resolution": "https://liquipedia.net/mobilelegends/Main_Page",
    "ordering": "home",
    "tags": "1,64,102750,100639",
    "series": "10426",
    "createdAt": "2025-11-21T15:51:20.402563Z"
  },
  {
    "id": 51,
    "sport": "OW",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/overwatch-16b28332a4.jpg",
    "resolution": "https://liquipedia.net/overwatch/Main_Page",
    "ordering": "home",
    "tags": "1,64,102753,100639",
    "series": "10430",
    "createdAt": "2025-11-21T15:51:21.270947Z"
  },
  {
    "id": 52,
    "sport": "KOG",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/honor-of-kings-fb99edf26f.jpg",
    "resolution": "https://liquipedia.net/honorofkings/Main_Page",
    "ordering": "home",
    "tags": "1,64,102757,100639",
    "series": "10434",
    "createdAt": "2025-11-21T15:51:21.954974Z"
  },
  {
    "id": 53,
    "sport": "CODMW",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/call-of-duty-208ecf2953.png",
    "resolution": "https://liquipedia.net/callofduty/Main_Page",
    "ordering": "home",
    "tags": "1,64,100230,100639",
    "series": "10427",
    "createdAt": "2025-11-21T15:51:22.638597Z"
  },
  {
    "id": 54,
    "sport": "FIFA",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/EA-fifa-afad164704.jpg",
    "resolution": "https://liquipedia.net/easportsfc/Main_Page",
    "ordering": "home",
    "tags": "1,64,102751,100639",
    "series": "10428",
    "createdAt": "2025-11-21T15:51:23.300418Z"
  },
  {
    "id": 55,
    "sport": "LOL-WILD-RIFT",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/lol-wild-rift-3d35201677.jpg",
    "resolution": "https://liquipedia.net/wildrift/Main_Page",
    "ordering": "home",
    "tags": "1,64,102752,100639",
    "series": "10429",
    "createdAt": "2025-11-21T15:51:23.973051Z"
  },
  {
    "id": 56,
    "sport": "PUBG",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/PUBG-13352fbd7d.jpg",
    "resolution": "https://liquipedia.net/pubg/Main_Page",
    "ordering": "home",
    "tags": "1,64,102754,100639",
    "series": "10431",
    "createdAt": "2025-11-21T15:51:24.659144Z"
  },
  {
    "id": 57,
    "sport": "R6SIEGE",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/rainbow-6-siege-049a0d8344.jpg",
    "resolution": "https://liquipedia.net/rainbowsix/Main_Page",
    "ordering": "home",
    "tags": "1,64,102755,100639",
    "series": "10432",
    "createdAt": "2025-11-21T15:51:25.341644Z"
  },
  {
    "id": 58,
    "sport": "RL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/rocket-league-0c26a313e4.jpg",
    "resolution": "https://liquipedia.net/rocketleague/Main_Page",
    "ordering": "home",
    "tags": "1,64,102756,100639",
    "series": "10433",
    "createdAt": "2025-11-21T15:51:26.026759Z"
  },
  {
    "id": 59,
    "sport": "STARCRAFT-2",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/sc2-da9943f1dd.jpg",
    "resolution": "https://liquipedia.net/starcraft2/Main_Page",
    "ordering": "home",
    "tags": "1,64,102758,100639",
    "series": "10435",
    "createdAt": "2025-11-21T15:51:26.714227Z"
  },
  {
    "id": 60,
    "sport": "STARCRAFT-BROOD-WAR",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/sc2-bw-35ef47117d.jpg",
    "resolution": "https://liquipedia.net/starcraft/Main_Page",
    "ordering": "home",
    "tags": "1,64,102759,100639",
    "series": "10436",
    "createdAt": "2025-11-21T15:51:27.409858Z"
  },
  {
    "id": 61,
    "sport": "COL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/uefa-conference-league-798904aed0.png",
    "resolution": "https://www.uefa.com/uefaconferenceleague/",
    "ordering": "home",
    "tags": "1,100639,100350,102763",
    "series": "10437",
    "createdAt": "2025-11-21T15:51:28.093293Z"
  },
  {
    "id": 62,
    "sport": "CDE",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/coupe-france-soccer-6cf56ac790.png",
    "resolution": "https://www.fff.fr/competitions/coupe-de-france/",
    "ordering": "home",
    "tags": "1,100639,100350,102604",
    "series": "10315",
    "createdAt": "2025-11-21T15:51:28.780088Z"
  },
  {
    "id": 63,
    "sport": "DFB",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/DFB-Pokal-ebed3c1834.png",
    "resolution": "https://www.dfb.de/dfb-pokal/",
    "ordering": "home",
    "tags": "1,100639,100350,102154",
    "series": "10317",
    "createdAt": "2025-11-21T15:51:29.457953Z"
  },
  {
    "id": 64,
    "sport": "BRA",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/brasilerirao-image-52ef283574.png",
    "resolution": "https://www.cbf.com.br/",
    "ordering": "home",
    "tags": "1,100639,100350,102648",
    "series": "10359",
    "createdAt": "2025-11-21T15:51:30.14333Z"
  },
  {
    "id": 65,
    "sport": "JAP",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/japan-league-a40db9c2f9.png",
    "resolution": "https://www.jleague.jp/",
    "ordering": "home",
    "tags": "1,100639,100350,102649",
    "series": "10360",
    "createdAt": "2025-11-21T15:51:30.983633Z"
  },
  {
    "id": 66,
    "sport": "JA2",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/japan-j2-leauge-69530d7b40.png",
    "resolution": "https://www.jleague.jp/",
    "ordering": "home",
    "tags": "1,100639,100350,102770",
    "series": "10443",
    "createdAt": "2025-11-21T15:51:31.67672Z"
  },
  {
    "id": 67,
    "sport": "KOR",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/k-league-87b53492f4.png",
    "resolution": "https://www.kleague.com/",
    "ordering": "home",
    "tags": "1,100639,100350,102771",
    "series": "10444",
    "createdAt": "2025-11-21T15:51:32.341395Z"
  },
  {
    "id": 68,
    "sport": "SPL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/saudi-league-0eb74ab5b8.png",
    "resolution": "https://www.spl.com.sa/",
    "ordering": "home",
    "tags": "1,100639,100350,102650",
    "series": "10361",
    "createdAt": "2025-11-21T15:51:33.024621Z"
  },
  {
    "id": 69,
    "sport": "CHI",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/chinese-super-league-39d902bcb6.png",
    "resolution": "https://www.cfa.com.cn/",
    "ordering": "home",
    "tags": "1,100639,100350,102764",
    "series": "10439",
    "createdAt": "2025-11-21T15:51:33.700275Z"
  },
  {
    "id": 70,
    "sport": "AUS",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/a-league-6595bd3047.jpg",
    "resolution": "https://www.aleague.com.au/",
    "ordering": "home",
    "tags": "1,100639,100350,102765",
    "series": "10438",
    "createdAt": "2025-11-21T15:51:34.379497Z"
  },
  {
    "id": 71,
    "sport": "IND",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/indian-super-league-726b3b2df4.png",
    "resolution": "https://www.indiansuperleague.com/",
    "ordering": "home",
    "tags": "1,100639,100350,102653",
    "series": "10364",
    "createdAt": "2025-11-21T15:51:35.051642Z"
  },
  {
    "id": 72,
    "sport": "NOR",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/norwegian-elite-2078e62a98.jpg",
    "resolution": "https://www.eliteserien.no/",
    "ordering": "home",
    "tags": "1,100639,100350,102651",
    "series": "10362",
    "createdAt": "2025-11-21T15:51:35.740373Z"
  },
  {
    "id": 73,
    "sport": "DEN",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/superliga-b28b8e3c7c.png",
    "resolution": "https://www.superliga.dk/",
    "ordering": "home",
    "tags": "1,100639,100350,102652",
    "series": "10363",
    "createdAt": "2025-11-21T15:51:36.421086Z"
  },
  {
    "id": 74,
    "sport": "POR",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/liga-portugal-18a39e1e8d.png",
    "resolution": "https://www.ligaportugal.pt/",
    "ordering": "home",
    "tags": "1,100639,100350,101772",
    "series": "10330",
    "createdAt": "2025-11-21T15:51:37.085249Z"
  },
  {
    "id": 75,
    "sport": "TEST",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/icc-world-test-a3388b385f.jpg",
    "resolution": "https://www.icc-cricket.com/fixtures-results",
    "ordering": "home",
    "tags": "1,517,100639,102842",
    "series": "10661",
    "createdAt": "2025-11-21T15:51:37.766398Z"
  },
  {
    "id": 76,
    "sport": "SHE",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/cricket-sheffield-shield-7aba596ab9.png",
    "resolution": "https://www.cricket.com.au/matches",
    "ordering": "home",
    "tags": "1,517,100639,102817",
    "series": "10453",
    "createdAt": "2025-11-21T15:51:38.462434Z"
  },
  {
    "id": 77,
    "sport": "SASA",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/cricket-sa-twenty-e736ea9c36.jpg",
    "resolution": "https://www.icc-cricket.com/fixtures-results",
    "ordering": "home",
    "tags": "1,517,100639,102814",
    "series": "10450",
    "createdAt": "2025-11-21T15:51:39.123618Z"
  },
  {
    "id": 78,
    "sport": "LPL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/cricket-lanka-premier-league-a0813e2f20.png",
    "resolution": "https://www.icc-cricket.com/fixtures-results",
    "ordering": "home",
    "tags": "1,517,100639,102812",
    "series": "10448",
    "createdAt": "2025-11-21T15:51:39.79661Z"
  },
  {
    "id": 79,
    "sport": "PSP",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/cricket-pakistan-tri-series.png",
    "resolution": "https://www.icc-cricket.com/fixtures-results",
    "ordering": "home",
    "tags": "1,517,100639,102811",
    "series": "10447",
    "createdAt": "2025-11-21T15:51:40.471526Z"
  },
  {
    "id": 80,
    "sport": "KBO",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/kbo-8cac2c2a6e.png",
    "resolution": "https://www.koreabaseball.com/",
    "ordering": "away",
    "tags": "1,100639,678,102668",
    "series": "10370",
    "createdAt": "2025-11-21T15:51:41.13679Z"
  },
  {
    "id": 81,
    "sport": "SHL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/hockey-shl-5ebf2bfd88.png",
    "resolution": "https://www.eliteprospects.com/league/shl",
    "ordering": "home",
    "tags": "1,899,100088,102906",
    "series": "10695",
    "createdAt": "2025-11-25T20:39:02.395788Z"
  },
  {
    "id": 82,
    "sport": "CEHL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/hockey-cehl-224d6e08ff.png",
    "resolution": "https://www.hokej.cz/tipsport-extraliga",
    "ordering": "home",
    "tags": "1,100639,100088,102910",
    "series": "10702",
    "createdAt": "2025-11-25T23:09:41.647301Z"
  },
  {
    "id": 83,
    "sport": "DEHL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/hockey-dehl-c1841cef09.png",
    "resolution": "https://www.penny-del.org/en/del/schedule-and-results.html",
    "ordering": "home",
    "tags": "1,100639,100088,102909",
    "series": "10701",
    "createdAt": "2025-11-25T23:10:20.978685Z"
  },
  {
    "id": 84,
    "sport": "SNHL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/hockey-snhl-b92d9c89b1.png",
    "resolution": "https://www.nationalleague.ch/",
    "ordering": "home",
    "tags": "1,100639,100088,100642",
    "series": "102911",
    "createdAt": "2025-11-25T23:11:18.212044Z"
  },
  {
    "id": 85,
    "sport": "KHL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/hockey-khl-a7c05698f3.png",
    "resolution": "https://en.khl.ru/calendar/",
    "ordering": "home",
    "tags": "1,100639,100088,102908",
    "series": "10700",
    "createdAt": "2025-11-25T23:11:35.52384Z"
  },
  {
    "id": 86,
    "sport": "AHL",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/hockey-ahl-08180d2ef0.png",
    "resolution": "https://theahl.com/stats/schedule",
    "ordering": "away",
    "tags": "1,100639,100088,102907",
    "series": "10699",
    "createdAt": "2025-11-25T23:12:22.954001Z"
  },
  {
    "id": 87,
    "sport": "CRINT",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/cricket-ball-a0b0bf2dc9.png",
    "resolution": "https://www.icc-cricket.com/",
    "ordering": "home",
    "tags": "1,100639,517,102803",
    "series": "10528",
    "createdAt": "2025-12-07T00:14:46.041607Z"
  },
  {
    "id": 4,
    "sport": "CBB",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/ncaab1.png",
    "resolution": "https://www.ncaa.com/",
    "ordering": "away",
    "tags": "1,101178,100639,101954",
    "series": "10470",
    "createdAt": "2025-11-05T19:27:45.399303Z"
  },
  {
    "id": 91,
    "sport": "CRAUS",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/cricket-ball-a0b0bf2dc9.png",
    "resolution": "https://www.icc-cricket.com/",
    "ordering": "home",
    "tags": "1,100639,517,102946",
    "series": "10752",
    "createdAt": "2025-12-07T00:15:33.702304Z"
  },
  {
    "id": 89,
    "sport": "CRENG",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/cricket-ball-a0b0bf2dc9.png",
    "resolution": "https://www.icc-cricket.com/",
    "ordering": "home",
    "tags": "1,100639,517,102944",
    "series": "10750",
    "createdAt": "2025-12-07T00:15:18.875767Z"
  },
  {
    "id": 94,
    "sport": "CRNEW",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/cricket-ball-a0b0bf2dc9.png",
    "resolution": "https://www.icc-cricket.com/",
    "ordering": "home",
    "tags": "1,100639,517,102949",
    "series": "10755",
    "createdAt": "2025-12-07T00:15:59.720992Z"
  },
  {
    "id": 88,
    "sport": "CRIND",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/cricket-ball-a0b0bf2dc9.png",
    "resolution": "https://www.icc-cricket.com/",
    "ordering": "home",
    "tags": "1,100639,517,102943",
    "series": "10748",
    "createdAt": "2025-12-07T00:15:05.182139Z"
  },
  {
    "id": 92,
    "sport": "CRSOU",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/cricket-ball-a0b0bf2dc9.png",
    "resolution": "https://www.icc-cricket.com/",
    "ordering": "home",
    "tags": "1,100639,517,102947",
    "series": "10753",
    "createdAt": "2025-12-07T00:15:37.711554Z"
  },
  {
    "id": 90,
    "sport": "CRPAK",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/cricket-ball-a0b0bf2dc9.png",
    "resolution": "https://www.icc-cricket.com/",
    "ordering": "home",
    "tags": "1,100639,517,102945",
    "series": "10751",
    "createdAt": "2025-12-07T00:15:31.112233Z"
  },
  {
    "id": 93,
    "sport": "CRUAE",
    "image": "https://polymarket-upload.s3.us-east-2.amazonaws.com/cricket-ball-a0b0bf2dc9.png",
    "resolution": "https://www.icc-cricket.com/",
    "ordering": "home",
    "tags": "1,100639,517,102948",
    "series": "10754",
    "createdAt": "2025-12-07T00:15:42.039485Z"
  }
] as const;

export type SportsMarket = typeof SPORTS_MARKETS[number];
export type SportType = SportsMarket['sport'];

// 运动类型颜色配置
const SPORT_COLORS: Record<string, string> = {
  // 篮球类 - 紫色系
  NBA: 'bg-purple-100 text-purple-700',
  NCAAB: 'bg-violet-100 text-violet-700',
  WNBA: 'bg-fuchsia-100 text-fuchsia-700',
  CBB: 'bg-purple-100 text-purple-700',
  CWBB: 'bg-violet-100 text-violet-700',
  // 美式足球 - 橙色系
  NFL: 'bg-orange-100 text-orange-700',
  CFB: 'bg-amber-100 text-amber-700',
  // 冰球 - 蓝色系
  NHL: 'bg-blue-100 text-blue-700',
  AHL: 'bg-sky-100 text-sky-700',
  KHL: 'bg-cyan-100 text-cyan-700',
  SHL: 'bg-blue-100 text-blue-700',
  // 棒球 - 红色系
  MLB: 'bg-red-100 text-red-700',
  KBO: 'bg-rose-100 text-rose-700',
  // 足球 - 绿色系
  SOCCER: 'bg-green-100 text-green-700',
  EPL: 'bg-green-100 text-green-700',
  LAL: 'bg-emerald-100 text-emerald-700',
  BUN: 'bg-lime-100 text-lime-700',
  SEA: 'bg-teal-100 text-teal-700',
  FL1: 'bg-green-100 text-green-700',
  UCL: 'bg-indigo-100 text-indigo-700',
  UEL: 'bg-orange-100 text-orange-700',
  MLS: 'bg-green-100 text-green-700',
  // 电竞 - 靛蓝色系
  DOTA2: 'bg-indigo-100 text-indigo-700',
  LOL: 'bg-blue-100 text-blue-700',
  CS2: 'bg-yellow-100 text-yellow-700',
  VALORANT: 'bg-rose-100 text-rose-700',
  // 网球 - 黄色系
  ATP: 'bg-yellow-100 text-yellow-700',
  WTA: 'bg-amber-100 text-amber-700',
  // 格斗 - 玫红色系
  MMA: 'bg-rose-100 text-rose-700',
  // 板球 - 青色系
  IPL: 'bg-cyan-100 text-cyan-700',
  T20: 'bg-teal-100 text-teal-700',
  ODI: 'bg-sky-100 text-sky-700',
}

// 默认颜色
const DEFAULT_COLOR = 'bg-gray-100 text-gray-700'

/**
 * 根据 sport 获取颜色
 */
export function getSportColor(sport: string): string {
  return SPORT_COLORS[sport.toUpperCase()] || DEFAULT_COLOR
}
