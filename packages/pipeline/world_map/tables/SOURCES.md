# Sources of the map

This map was written for world.yoyaku.io: the choice of genres, their families, the links, the records, the walks, the
texts of the cities, and every sentence. Its facts come from the sources below, each cited where it is used.

The rules for everyone who worked on it: take facts, never a sentence; nothing from the Discogs API; no search and no
download on YouTube; one request a second at most to any site.

## What was used

| Source | Licence | What it gave | Date |
|---|---|---|---|
| [MusicBrainz](https://musicbrainz.org/genres): genres, their other names, the relations between them | CC0 1.0 | names, other names, links | 25 December 2026 |
| [Wikidata](https://www.wikidata.org): items for genres of music | CC0 1.0 | names, other names, dates, places, links | 25 December 2026 |
| [Discogs](https://data.discogs.com): monthly data; our copy holds 969,064 records | CC0 1.0 | styles, dates, countries, the records and the addresses of their videos | data of 1 March 2026 |
| [Wikipedia](https://www.wikipedia.org) | text under CC BY-SA 4.0; facts only, no text taken | facts, each with the address of its page | 25 and 26 December 2026 |
| Magazines, radio stations, museums, labels, shops, festivals: the 154 other sites listed below | all rights theirs; facts only, no text taken | facts, each with the address of its page | 25 December 2026 |
| yoyaku.io: the styles and the records in stock | ours | the styles of the shop and where they lead | 25 and 26 December 2026 |
| world.yoyaku.io: the 49 cities and their positions, the old addresses of the genres | ours | cities, old addresses | 25 December 2026 |
| YouTube: the public oEmbed address, asked once for each video | YouTube's terms of service | whether a video still plays on other sites, its title and its channel | 25 December 2026 |

A video is on the map only when its address is in the Discogs data.

No other map of electronic music is a source.

## Where each fact is cited

| File | Column | What stands there |
|---|---|---|
| `genres.csv` | `evidence` | the genre's entry in MusicBrainz or Wikidata, or `discogs:<style>`: the name exists |
| `genres.csv` | `text_sources` | the pages behind the text and the year |
| `links.csv` | `evidence` | the relation in MusicBrainz or Wikidata, or a page that states the influence |
| `records.csv` | `evidence` | a page that places the record, or its artist, in the genre, or `discogs:<style>` when the style is precise |
| `cities.csv` | `sources` | the pages behind the text |
| `city_links.csv` | `evidence` | the pages behind the route |
| `walks.csv` | none | see "Sources of the walks" below |

The year of a record is the one in the Discogs data, except for these 13, where the data holds a later pressing, no year
or a wrong one:

- DJ Seinfeld, Time Spent Away From U (`lofihouse`): 2017, in the data none
- Konflict, Messiah / Beckoning (`neurofunk`): 2000, in the data 2005
- Hooverphonic, A New Stereophonic Sound Spectacular (`triphop`): 1996, in the data 1997
- Knud Viktor, Ambiances / Images (`fieldrecording`): 1972, in the data 2017
- 猫 シ Corp., Palm Mall (`vaporwave`): 2014, in the data 2016
- A Split-Second, Flesh (`newbeat`): 1986, in the data 1987
- Bonde Do Tigrão, Furação 2000 Presents Thu Thuca (`bailefunk`): 2001, in the data 2004
- PinkPantheress, Boy's A Liar (`jerseyclub`): 2022, in the data 2023
- Pax Nicholas And The Nettey Family, Na Teef Know De Road Of Teef (`afrobeat`): 1973, in the data 1975
- Dissidenten, Sahara Electric (`worldbeat`): 1984, in the data 1983
- Frederic Galliano, Kuduro Sound System (`kuduro`): 2006, in the data 2009
- El General, Te Ves Buena / Pu Tun Tun (`reggaeton`): 1990, in the data 1991
- Teno Afrika, Amapiano Selections (`amapiano`): 2020, in the data 2021

## Every site cited

1096 addresses on 158 sites.

| Site | Addresses | In |
|---|---|---|
| `en.wikipedia.org` | 474 | cities, city_links, genres, links, records, walks |
| `wikidata.org` | 149 | genres, links |
| `musicbrainz.org` | 143 | genres, links, records |
| `daily.redbullmusicacademy.com` | 22 | cities, city_links, genres, links, walks |
| `ra.co` | 21 | cities, genres, links, records |
| `daily.bandcamp.com` | 20 | cities, city_links, genres, links, records |
| `djmag.com` | 11 | cities, city_links, genres, links, records, walks |
| `mixmag.net` | 11 | genres, records |
| `xlr8r.com` | 11 | genres, links, records, walks |
| `factmag.com` | 10 | genres, records |
| `timeline.carnegiehall.org` | 7 | genres, records |
| `vice.com` | 7 | cities, city_links, genres, links, records |
| `articles.roland.com` | 6 | genres, links, records |
| `beatportal.com` | 6 | genres, links, records, walks |
| `crackmagazine.net` | 4 | cities, city_links, genres, records |
| `redbullmusicacademy.com` | 4 | cities, genres, walks |
| `thevinylfactory.com` | 4 | genres, records |
| `udiscovermusic.com` | 4 | genres |
| `artsandculture.google.com` | 3 | genres |
| `encyclopedia.com` | 3 | genres |
| `musicradar.com` | 3 | genres |
| `scenenoise.com` | 3 | cities |
| `soundonsound.com` | 3 | genres, walks |
| `stereofox.com` | 3 | genres, records |
| `thenationalnews.com` | 3 | cities, genres |
| `thequietus.com` | 3 | cities, genres, records |
| `ableton.com` | 2 | cities, genres |
| `afropop.org` | 2 | cities, genres, links |
| `attackmagazine.com` | 2 | genres |
| `bbc.co.uk` | 2 | genres, walks |
| `classical-music.com` | 2 | genres, links |
| `ctm-festival.de` | 2 | cities |
| `electronicsound.co.uk` | 2 | genres |
| `en.debaser.it` | 2 | records |
| `grammy.com` | 2 | genres |
| `groove.de` | 2 | cities |
| `hyperallergic.com` | 2 | genres |
| `i-d.co` | 2 | cities, genres, records |
| `magazine.waxpoetics.com` | 2 | genres, records |
| `melodigging.com` | 2 | genres |
| `meoko.net` | 2 | genres, links, records, walks |
| `npr.org` | 2 | genres |
| `pitchfork.com` | 2 | genres |
| `remezcla.com` | 2 | cities, genres |
| `rushhour.nl` | 2 | records |
| `testpressing.org` | 2 | genres, links, records |
| `thefader.com` | 2 | genres, records |
| `theguardian.com` | 2 | genres |
| `thewire.co.uk` | 2 | records |
| `timeout.com` | 2 | genres |
| `treblezine.com` | 2 | genres, records |
| `wdet.org` | 2 | genres, links |
| `6amgroup.com` | 1 | genres, records |
| `africainwords.com` | 1 | genres |
| `afristay.com` | 1 | walks |
| `albumism.com` | 1 | genres, records |
| `amnesia.es` | 1 | city_links |
| `andrewryce.substack.com` | 1 | records |
| `archive.kyivpost.com` | 1 | cities |
| `armadamusic.com` | 1 | genres, records |
| `artforum.com` | 1 | genres |
| `blacksine.org` | 1 | genres, links |
| `blog.roughtrade.com` | 1 | genres |
| `blog.zzounds.com` | 1 | genres |
| `blogthehum.com` | 1 | records |
| `brightonsource.co.uk` | 1 | genres |
| `brusselstimes.com` | 1 | cities, city_links |
| `chicagoreader.com` | 1 | genres, records |
| `chilango.com` | 1 | cities |
| `clashmusic.com` | 1 | cities |
| `conemagazine.com` | 1 | records |
| `dancingastronaut.com` | 1 | records |
| `dazed.me` | 1 | cities |
| `dazeddigital.com` | 1 | cities |
| `deccanherald.com` | 1 | genres |
| `distantreader.org` | 1 | genres |
| `djhistory.com` | 1 | genres, links |
| `dutchnews.nl` | 1 | cities |
| `ebsco.com` | 1 | genres |
| `electrofunkroots.co.uk` | 1 | genres |
| `esquire.com` | 1 | genres |
| `fabriclondon.com` | 1 | walks |
| `faroutmagazine.co.uk` | 1 | cities |
| `fourfourmag.com` | 1 | records |
| `furious.com` | 1 | walks |
| `grayarea.co` | 1 | walks |
| `hardcultr.com` | 1 | genres, links |
| `hardwax.com` | 1 | records |
| `hessenschau.de` | 1 | cities |
| `hhv-mag.com` | 1 | records |
| `ich.unesco.org` | 1 | genres |
| `industrialstrengthrecords.bandcamp.com` | 1 | records |
| `ink19.com` | 1 | records |
| `insomniac.com` | 1 | genres |
| `inyourpocket.com` | 1 | cities |
| `irishtimes.com` | 1 | genres |
| `italiandiscostories.com` | 1 | cities |
| `italysegreta.com` | 1 | cities |
| `jordannews.jo` | 1 | cities |
| `juno.co.uk` | 1 | links |
| `koreatimes.co.kr` | 1 | cities |
| `loudandquiet.com` | 1 | genres |
| `loudersound.com` | 1 | genres |
| `magneticmag.com` | 1 | records |
| `meshkal.org` | 1 | cities |
| `mexicodesconocido.com.mx` | 1 | cities |
| `miaminewtimes.com` | 1 | links |
| `musicinafrica.net` | 1 | genres |
| `mwnlifestyle.com` | 1 | cities |
| `nl.wikipedia.org` | 1 | records |
| `norient.com` | 1 | cities, city_links |
| `noxudeep.com` | 1 | genres |
| `nps.gov` | 1 | genres |
| `oc-media.org` | 1 | cities |
| `orphiq.com` | 1 | walks |
| `orphx.bandcamp.com` | 1 | records |
| `oye-records.com` | 1 | records |
| `pan-african-music.com` | 1 | cities |
| `passionweiss.com` | 1 | cities |
| `pastemagazine.com` | 1 | walks |
| `pcgamer.com` | 1 | genres |
| `perfectcircuit.com` | 1 | genres |
| `pierreschaeffer.bandcamp.com` | 1 | walks |
| `planet.mu` | 1 | records |
| `putsch.org` | 1 | walks |
| `qantara.de` | 1 | cities |
| `qobuz.com` | 1 | genres |
| `radioamor.substack.com` | 1 | records |
| `ravenewworld.substack.com` | 1 | genres |
| `reference-global.com` | 1 | links |
| `resonantfutures.substack.com` | 1 | records |
| `roadbook.com` | 1 | cities |
| `rollingstone.com` | 1 | walks |
| `rollingstoneindia.com` | 1 | city_links |
| `scalar.usc.edu` | 1 | genres |
| `sfgate.com` | 1 | genres |
| `side-line.com` | 1 | genres |
| `some.ox.ac.uk` | 1 | genres |
| `soundbridge.io` | 1 | genres |
| `soundcloud.com` | 1 | genres |
| `soundohm.com` | 1 | records |
| `soundshelter.net` | 1 | records |
| `splice.com` | 1 | genres |
| `stonesthrow.com` | 1 | records |
| `theartsdesk.com` | 1 | genres |
| `theconversation.com` | 1 | genres |
| `theransomnote.com` | 1 | genres, links |
| `theweek.in` | 1 | cities |
| `theworld.org` | 1 | genres |
| `thirdbridgecreative.com` | 1 | records |
| `trommelmusic.com` | 1 | cities |
| `ukf.com` | 1 | records |
| `ultimae.com` | 1 | records |
| `villagevoice.com` | 1 | genres, links |
| `vpro.nl` | 1 | city_links |
| `wfae.org` | 1 | genres |
| `whenwedip.com` | 1 | records |
| `womex.com` | 1 | records |

## Sources of the walks

The addresses behind the note of each step.

### Where to Begin

- `where-to-begin` 1 funk: https://en.wikipedia.org/wiki/Funk, https://en.wikipedia.org/wiki/Cold_Sweat
- `where-to-begin` 2 disco: https://en.wikipedia.org/wiki/Earl_Young_(drummer), https://en.wikipedia.org/wiki/The_Love_I_Lost, https://en.wikipedia.org/wiki/House_music
- `where-to-begin` 3 house: https://en.wikipedia.org/wiki/House_music, https://en.wikipedia.org/wiki/Warehouse_(nightclub)
- `where-to-begin` 4 techno: https://en.wikipedia.org/wiki/Techno!_The_New_Dance_Sound_of_Detroit, https://en.wikipedia.org/wiki/Techno
- `where-to-begin` 5 trance: https://en.wikipedia.org/wiki/Trance_music, https://www.beatportal.com/features/trance-history-beatport/

### Soul Comes to London

- `soul-to-london` 1 soul: https://en.wikipedia.org/wiki/I_Got_a_Woman, https://en.wikipedia.org/wiki/Soul_music
- `soul-to-london` 2 disco: https://en.wikipedia.org/wiki/The_Loft_(New_York_City), https://en.wikipedia.org/wiki/Larry_Levan, https://daily.redbullmusicacademy.com/2016/05/the-music-got-me-a-brief-history-of-the-birth-of-house-in-new-york-city
- `soul-to-london` 3 garage: https://en.wikipedia.org/wiki/Paradise_Garage, https://en.wikipedia.org/wiki/Garage_house, https://daily.redbullmusicacademy.com/2016/05/the-music-got-me-a-brief-history-of-the-birth-of-house-in-new-york-city
- `soul-to-london` 4 ukgarage: https://en.wikipedia.org/wiki/UK_garage, https://en.wikipedia.org/wiki/Todd_Edwards
- `soul-to-london` 5 2-stepgarage: https://djmag.com/features/how-kelly-gs-remix-tina-moores-never-gonna-let-you-go-laid-blueprint-2-step-garage, https://en.wikipedia.org/wiki/Never_Gonna_Let_You_Go_(Tina_Moore_song)
- `soul-to-london` 6 dubstep: https://en.wikipedia.org/wiki/Skream, https://en.wikipedia.org/wiki/Big_Apple_Records, https://en.wikipedia.org/wiki/Dubstep

### Kingston, Bronx, London

- `kingston-bronx-london` 1 reggae: https://en.wikipedia.org/wiki/Do_the_Reggay, https://en.wikipedia.org/wiki/Reggae
- `kingston-bronx-london` 2 dub: https://en.wikipedia.org/wiki/King_Tubby, https://en.wikipedia.org/wiki/Dub_music
- `kingston-bronx-london` 3 hiphop: https://www.pastemagazine.com/music/dj-kool-herc/dj-kool-herc-the-back-to-school-party-that-started, https://en.wikipedia.org/wiki/DJ_Kool_Herc, https://en.wikipedia.org/wiki/1520_Sedgwick_Avenue
- `kingston-bronx-london` 4 breaks: https://en.wikipedia.org/wiki/Amen_break, https://www.bbc.co.uk/news/magazine-32087287
- `kingston-bronx-london` 5 breakbeathardcore: https://en.wikipedia.org/wiki/Breakbeat_hardcore, https://en.wikipedia.org/wiki/Jungle_music
- `kingston-bronx-london` 6 jungle: https://en.wikipedia.org/wiki/Incredible_(M-Beat_song), https://en.wikipedia.org/wiki/Jungle_music
- `kingston-bronx-london` 7 drumandbass: https://en.wikipedia.org/wiki/Timeless_(Goldie_album), https://en.wikipedia.org/wiki/Drum_and_bass

### The Quiet Road

- `the-quiet-road` 1 minimalism: https://en.wikipedia.org/wiki/In_C
- `the-quiet-road` 2 drone: https://en.wikipedia.org/wiki/La_Monte_Young, https://en.wikipedia.org/wiki/Drone_music
- `the-quiet-road` 3 ambient: https://en.wikipedia.org/wiki/Ambient_1:_Music_for_Airports
- `the-quiet-road` 4 ambienthouse: https://www.soundonsound.com/techniques/classic-tracks-orb-little-fluffy-clouds, https://www.furious.com/perfect/orb.html, https://en.wikipedia.org/wiki/Ambient_house
- `the-quiet-road` 5 ambienttechno: https://en.wikipedia.org/wiki/Selected_Ambient_Works_85%E2%80%9392, https://en.wikipedia.org/wiki/Ambient_techno
- `the-quiet-road` 6 idm: https://en.wikipedia.org/wiki/Artificial_Intelligence_(compilation_album), https://en.wikipedia.org/wiki/Intelligent_dance_music

### Machines Learn to Dance

- `machines-learn-to-dance` 1 musiqueconcrete: https://pierreschaeffer.bandcamp.com/album/uvres-1948-1952, https://en.wikipedia.org/wiki/Cinq_%C3%A9tudes_de_bruits
- `machines-learn-to-dance` 2 electroacoustic: https://en.wikipedia.org/wiki/Gesang_der_J%C3%BCnglinge, https://en.wikipedia.org/wiki/Electroacoustic_music
- `machines-learn-to-dance` 3 krautrock: https://en.wikipedia.org/wiki/Can_(band), https://www.rollingstone.com/music/music-news/can-co-founder-holger-czukay-dead-at-79-204270/
- `machines-learn-to-dance` 4 synthpop: https://en.wikipedia.org/wiki/Synth-pop, https://en.wikipedia.org/wiki/Orchestral_Manoeuvres_in_the_Dark
- `machines-learn-to-dance` 5 electro: https://www.soundonsound.com/techniques/classic-tracks-afrika-bambaataa-soulsonic-force-planet-rock, https://en.wikipedia.org/wiki/Planet_Rock_(song)
- `machines-learn-to-dance` 6 detroittechno: https://en.wikipedia.org/wiki/Detroit_techno

### Detroit to Bucharest

- `detroit-to-bucharest` 1 detroittechno: https://en.wikipedia.org/wiki/Strings_of_Life, https://en.wikipedia.org/wiki/Detroit_techno
- `detroit-to-bucharest` 2 minimaltechno: https://en.wikipedia.org/wiki/Minimal_Nation, https://en.wikipedia.org/wiki/Minimal_techno
- `detroit-to-bucharest` 3 dubtechno: https://www.redbullmusicacademy.com/lectures/moritz-von-oswald-early-morning-freestyles/, https://en.wikipedia.org/wiki/Hard_Wax, https://en.wikipedia.org/wiki/Basic_Channel, https://en.wikipedia.org/wiki/Dub_techno
- `detroit-to-bucharest` 4 minimal: https://daily.redbullmusicacademy.com/2018/09/berlin-minimal-techno-oral-history
- `detroit-to-bucharest` 5 microhouse: https://en.wikipedia.org/wiki/Microhouse
- `detroit-to-bucharest` 6 rominimal: https://www.fabriclondon.com/posts/in-profile-a-potted-history-of-petre-inspirescu, https://meoko.net/news/how-romania-help-change-the-face-of-house-music, https://xlr8r.com/features/romania-exquisitely-elusive/

### From Noise to Gabber

- `from-noise-to-gabber` 1 noise: https://en.wikipedia.org/wiki/The_Art_of_Noises, https://en.wikipedia.org/wiki/Noise_music, https://en.wikipedia.org/wiki/Luigi_Russolo
- `from-noise-to-gabber` 2 industrial: https://en.wikipedia.org/wiki/Throbbing_Gristle, https://en.wikipedia.org/wiki/Industrial_music
- `from-noise-to-gabber` 3 ebm: https://en.wikipedia.org/wiki/Deutsch_Amerikanische_Freundschaft, https://en.wikipedia.org/wiki/Front_242, https://en.wikipedia.org/wiki/Electronic_body_music
- `from-noise-to-gabber` 4 newbeat: https://en.wikipedia.org/wiki/New_beat, https://grayarea.co/magazine/city-beats-brussels
- `from-noise-to-gabber` 5 belgiantechno: https://en.wikipedia.org/wiki/Belgian_hardcore_techno
- `from-noise-to-gabber` 6 hardcore: https://en.wikipedia.org/wiki/Marc_Trauner, https://www.redbullmusicacademy.com/lectures/marc-acardipane/
- `from-noise-to-gabber` 7 gabber: https://en.wikipedia.org/wiki/Gabber, https://putsch.org/en/journal/gabber-histoire/

### House in South Africa

- `house-in-south-africa` 1 house: https://en.wikipedia.org/wiki/House_music, https://en.wikipedia.org/wiki/Kwaito
- `house-in-south-africa` 2 deephouse: https://en.wikipedia.org/wiki/Larry_Heard, https://en.wikipedia.org/wiki/Deep_house
- `house-in-south-africa` 3 kwaito: https://en.wikipedia.org/wiki/Kwaito, https://en.wikipedia.org/wiki/Afro_house, https://en.wikipedia.org/wiki/Boom_Shaka, https://orphiq.com/resources/what-is-kwaito
- `house-in-south-africa` 4 afrohouse: https://en.wikipedia.org/wiki/Afro_house, https://en.wikipedia.org/wiki/Black_Coffee_(DJ)
- `house-in-south-africa` 5 gqom: https://djmag.com/content/recognise-dj-lag, https://en.wikipedia.org/wiki/Gqom
- `house-in-south-africa` 6 amapiano: https://en.wikipedia.org/wiki/Amapiano, https://www.afristay.com/amapiano-explained/
