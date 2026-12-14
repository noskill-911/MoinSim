-- Apply as the project database owner. Safe to rerun over the preparation schema.
begin;

create schema if not exists traumasim_private;
revoke all on schema traumasim_private from public, anon, authenticated;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
-- Resolve pgcrypto whether it was installed by Supabase or the preparation script.
set local search_path = pg_catalog, extensions, public;

create table if not exists public.traumasim_sessions (
 id uuid primary key default gen_random_uuid(),
 title text not null,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default (now() + interval '24 hours')
);
create table if not exists public.traumasim_patients (
 id uuid primary key default gen_random_uuid(),
 session_id uuid not null references public.traumasim_sessions(id) on delete cascade,
 patient_key text not null,
 started_at timestamptz,
 paused_at timestamptz,
 accumulated_pause_seconds numeric not null default 0,
 state jsonb not null default '{}'::jsonb,
 updated_at timestamptz not null default now(),
 unique(session_id, patient_key)
);
alter table public.traumasim_sessions
 add column if not exists trainer_id uuid references auth.users(id) on delete cascade,
 add column if not exists case_key text not null default 'vu-baum',
 add column if not exists signing_key uuid not null default gen_random_uuid(),
 add column if not exists triage_mode text not null default 'automatic' check (triage_mode in ('automatic', 'choose', 'exam')),
 add column if not exists arrived_at timestamptz,
 add column if not exists inactive_at timestamptz;
-- The installation day is already handled. New exercises start on their local creation day.
alter table public.traumasim_sessions add column if not exists last_reset_day date not null
 default ((statement_timestamp() at time zone 'Europe/Berlin')::date);

alter table public.traumasim_patients
 add column if not exists revision integer not null default 0,
 add column if not exists scenario_model jsonb,
 add column if not exists first_triage_at timestamptz,
 add column if not exists first_triage_source text check (first_triage_source in ('student_choice', 'automatic', 'instructor')),
 add column if not exists first_care_at timestamptz,
 add column if not exists identity_profile jsonb;
alter table public.traumasim_patients
 add column if not exists first_support_at timestamptz,
 add column if not exists first_conversation_at timestamptz,
 add column if not exists first_finding_at timestamptz;

create table if not exists traumasim_private.triage_decisions (
 patient_id uuid not null references public.traumasim_patients(id) on delete cascade,
 event_id uuid not null,
 recorded_at timestamptz not null,
 elapsed integer not null check (elapsed >= 0),
 selection text not null check (selection in ('green', 'yellow', 'red', 'affected', 'black','unaffected')),
 target text not null check (target in ('green', 'yellow', 'red', 'unaffected','affected', 'black')),
 primary key (patient_id, event_id)
);
alter table traumasim_private.triage_decisions enable row level security;
revoke all on traumasim_private.triage_decisions from public, anon, authenticated;

create index if not exists traumasim_sessions_trainer on public.traumasim_sessions (trainer_id, created_at desc);

alter table public.traumasim_sessions enable row level security;
alter table public.traumasim_patients enable row level security;
revoke all on public.traumasim_sessions, public.traumasim_patients from public, anon, authenticated;

create table if not exists traumasim_private.trainers (
 email text primary key check (email = lower(btrim(email)))
);
create table if not exists traumasim_private.models (
 case_key text not null,
 patient_key text not null,
 model jsonb not null,
 primary key (case_key, patient_key)
);
create table if not exists traumasim_private.bus_templates (
 capacity integer primary key check (capacity in (5, 10)),
 title text not null,
 briefing text not null,
 patients jsonb not null
);
create table if not exists traumasim_private.exercise_templates (
 id uuid primary key default gen_random_uuid(),
 trainer_id uuid not null references auth.users(id) on delete cascade,
 title text not null,
 case_key text not null,
 patients jsonb not null,
 created_at timestamptz not null default now(),
 unique (trainer_id, title)
);
alter table traumasim_private.exercise_templates
 add column if not exists triage_mode text not null default 'automatic' check (triage_mode in ('automatic', 'choose', 'exam'));
-- Preserve existing modes and templates. A release only applies to this run.
alter table public.traumasim_sessions
 add column if not exists review_released_at timestamptz,
 drop constraint if exists traumasim_sessions_triage_mode_check,
 add constraint traumasim_sessions_triage_mode_check check (triage_mode in ('automatic','choose','exam'));
alter table traumasim_private.exercise_templates
 drop constraint if exists exercise_templates_triage_mode_check,
 add constraint exercise_templates_triage_mode_check check (triage_mode in ('automatic','choose','exam'));
alter table traumasim_private.triage_decisions
 add column if not exists action_at timestamptz,
 drop constraint if exists triage_decisions_target_check,
 add constraint triage_decisions_target_check check(target in ('green','yellow','red','affected','black','unaffected')),
 drop constraint if exists triage_decisions_selection_check,
 add constraint triage_decisions_selection_check check(selection in ('green','yellow','red','affected','black','unaffected'));

create table if not exists traumasim_private.exercise_shares (
 session_id uuid not null references public.traumasim_sessions(id) on delete cascade,
 recipient_id uuid not null references auth.users(id) on delete cascade,
 recipient_email text not null check (recipient_email = lower(btrim(recipient_email))),
 token_hash bytea not null unique check (octet_length(token_hash) = 32),
 created_at timestamptz not null default now(),
 primary key (session_id, recipient_email)
);
create index if not exists traumasim_exercise_shares_recipient on traumasim_private.exercise_shares (recipient_id);
alter table traumasim_private.exercise_templates enable row level security;
alter table traumasim_private.exercise_shares enable row level security;
alter table traumasim_private.bus_templates enable row level security;
alter table traumasim_private.trainers enable row level security;
alter table traumasim_private.models enable row level security;
revoke all on all tables in schema traumasim_private from public, anon, authenticated;

create or replace function traumasim_private.patient_name_catalog()
returns table(full_name text, gender text, street text, locality text, background text)
language sql immutable set search_path = '' as $$
 -- Hamburg's Landeszentrale für politische Bildung and the Lexikon der Feuerwehr Hamburg.
 values
   ('Abelke Bleken', 'weiblich', 'Abelke-Bleken-Ring', 'Ochsenwerder, Bezirk Bergedorf', 'Führte einen Hof in Ochsenwerder und wurde 1583 nach einem Hexenprozess hingerichtet.'), -- https://hamburg-strassennamen.de/item/23--abelke-bleken-ring
   ('Agathe Lasch', 'weiblich', 'Agathe-Lasch-Weg', 'Othmarschen, Bezirk Altona', 'Germanistin und erste Professorin an der Universität Hamburg.'), -- https://hamburg-strassennamen.de/item/16--agathe-lasch-weg
   ('Agnes Gierck', 'weiblich', 'Agnes-Gierck-Weg', 'Langenhorn, Bezirk Hamburg-Nord', 'Engagierte sich in Langenhorn im Widerstand gegen den Nationalsozialismus.'), -- https://hamburg-strassennamen.de/item/18--agnes-gierck-weg
   ('Agnes Wolffson', 'weiblich', 'Agnes-Wolffson-Straße', 'Neuallermöhe, Bezirk Bergedorf', 'Förderte als Stifterin die Ausbildung von Mädchen und gründete Haushaltungsschulen.'), -- https://hamburg-strassennamen.de/item/20--agnes-wolffson-strasse
   ('Albert Ballin', 'männlich', 'Am Ballinkai', 'Altenwerder, Bezirk Harburg', 'Hamburger Reeder und Generaldirektor der HAPAG.'), -- https://hamburg-strassennamen.de/item/58--am-ballinkai
   ('Albertine Assor', 'weiblich', 'Albertine-Assor-Straße', 'Schnelsen, Bezirk Eimsbüttel', 'Baute in Schnelsen eine evangelische Diakonisseneinrichtung auf und leitete sie als Oberin.'), -- https://hamburg-strassennamen.de/item/30--albertine-assor-strasse
   ('Alexander Conze', 'männlich', 'Conzestraße', 'Nienstedten, Bezirk Altona', 'Archäologe und Hochschullehrer.'), -- https://hamburg-strassennamen.de/item/479--conzestrasse
   ('Alma Ohlmann', 'weiblich', 'Alma-Ohlmann-Weg', 'Lokstedt, Bezirk Eimsbüttel', 'Leitete jahrzehntelang Gymnastikgruppen und betreute einen Seniorenkreis.'), -- https://hamburg-strassennamen.de/item/2542--alma-ohlmann-weg
   ('Alma Wartenberg', 'weiblich', 'Alma-Wartenberg-Platz', 'Ottensen, Bezirk Altona', 'Setzte sich in Ottensen als Sozialdemokratin für Frauenrechte ein.'), -- https://hamburg-strassennamen.de/item/51--alma-wartenberg-platz
   ('Alwin Lippert', 'männlich', 'Alwin-Lippert-Weg', 'Niendorf, Bezirk Eimsbüttel', 'Besaß den Hof, an dessen Gelände der Weg liegt.'), -- https://hamburg-strassennamen.de/item/56--alwin-lippert-weg
   ('Amalie Dietrich', 'weiblich', 'Amalie-Dietrich-Stieg', 'Barmbek-Nord, Bezirk Hamburg-Nord', 'Botanikerin und Forschungsreisende, später Kustodin eines Hamburger Museums.'), -- https://hamburg-strassennamen.de/item/77--amalie-dietrich-stieg
   ('Amalie Sieveking', 'weiblich', 'Amalie-Sieveking-Weg und Sievekingdamm', 'Volksdorf (Bezirk Wandsbek) und Hamm (Bezirk Hamburg-Mitte)', 'Gründete 1832 einen Frauenverein für Armen- und Krankenpflege.'), -- https://hamburg-strassennamen.de/item/2833--sievekingdamm
   ('Amália Rodrigues', 'weiblich', 'Amalia-Rodrigues-Weg', 'Bahrenfeld, Bezirk Altona', 'Portugiesische Sängerin, die den Fado international bekannt machte.'), -- https://hamburg-strassennamen.de/item/76--amalia-rodrigues-weg
   ('Annie Kienast', 'weiblich', 'Annie-Kienast-Straße', 'Langenhorn, Bezirk Hamburg-Nord', 'Verkäuferin und Gewerkschafterin, nach dem Krieg Mitglied der Hamburgischen Bürgerschaft.'), -- https://hamburg-strassennamen.de/item/111--annie-kienast-strasse
   ('Anny Ahlers', 'weiblich', 'Anny-Ahlers-Weg', 'St. Pauli, Bezirk Hamburg-Mitte', 'Trat als Tänzerin, Schauspielerin und Operettensängerin an der Hamburger Volksoper auf.'), -- https://hamburg-strassennamen.de/item/2620--anny-ahlers-weg
   ('Anny Tollens', 'weiblich', 'Anny-Tollens-Weg', 'Rahlstedt, Bezirk Wandsbek', 'Leitete die Kinderstube Rahlstedt und engagierte sich in der Kommunalpolitik.'), -- https://hamburg-strassennamen.de/item/112--anny-tollens-weg
   ('August Böhme', 'männlich', 'Böhmestraße', 'Wandsbek, Bezirk Wandsbek', 'Tischlermeister und letzter Wehrführer der Freiwilligen Feuerwehr Wandsbek.'), -- https://epub.sub.uni-hamburg.de/epub/volltexte/2013/25292/pdf/Lexikon_der_Hamburger_Feuerwehr.pdf
   ('Auguste Caecilie Baur', 'weiblich', 'Auguste-Baur-Straße', 'Blankenese, Bezirk Altona', 'Unterstützte als Stifterin wohltätige Zwecke.'), -- https://hamburg-strassennamen.de/item/159--auguste-baur-strasse
   ('Auguste Schmidt', 'weiblich', 'Auguste-Schmidt-Weg', 'Neuallermöhe, Bezirk Bergedorf', 'Mitbegründerin des Allgemeinen Deutschen Frauenvereins.'), -- https://hamburg-strassennamen.de/item/162--auguste-schmidt-weg
   ('Carl von Ossietzky', 'männlich', 'Ossietzkystraße', 'Jenfeld, Bezirk Wandsbek', 'Publizist und Friedensnobelpreisträger, der vom NS-Regime verfolgt wurde.'), -- https://www.hamburg.de/521446
   ('Catharina Fellendorf', 'weiblich', 'Catharina-Fellendorf-Straße', 'Neuallermöhe, Bezirk Bergedorf', 'Leistete Widerstand gegen die NS-Diktatur und wurde 1944 in Plötzensee hingerichtet.'), -- https://hamburg-strassennamen.de/item/446--catharina-fellendorf-strasse
   ('Charlotte Mügge', 'weiblich', 'Charlotte-Mügge-Weg', 'Jenfeld, Bezirk Wandsbek', 'Half Deserteuren während der NS-Diktatur und wurde dafür inhaftiert.'), -- https://hamburg-strassennamen.de/item/453--charlotte-muegge-weg
   ('Charlotte Niese', 'weiblich', 'Charlotte-Niese-Straße', 'Osdorf, Bezirk Altona', 'Schrieb Erzählungen über das Leben in Norddeutschland.'), -- https://hamburg-strassennamen.de/item/454--charlotte-niese-strasse
   ('Christoph Probst', 'männlich', 'Christoph-Probst-Weg', 'Eppendorf, Bezirk Hamburg-Nord', 'Student und Mitglied der Widerstandsgruppe Weiße Rose.'), -- https://hamburg-strassennamen.de/item/466--christoph-probst-weg
   ('Christopher Johann Hennig Harms', 'männlich', 'Christopher-Harms-Weg', 'Kirchwerder, Bezirk Bergedorf', 'Schuhmachermeister, dessen Testament eine Stiftung für benachteiligte Kinder vorsah.'), -- https://hamburg-strassennamen.de/item/465--christopher-harms-weg
   ('Clemens Schultz', 'männlich', 'Clemens-Schultz-Straße', 'St. Pauli, Bezirk Hamburg-Mitte', 'Wirkte als Pastor in St. Pauli.'), -- https://hamburg-strassennamen.de/item/475--clemens-schultz-strasse
   ('Cord Dreyer', 'männlich', 'Cord-Dreyer-Weg', 'Niendorf, Bezirk Eimsbüttel', 'Stellmachermeister und von 1881 bis 1899 Gemeindevorsteher in Niendorf.'), -- https://hamburg-strassennamen.de/item/480--cord-dreyer-weg
   ('Edvard Grieg', 'männlich', 'Griegstraße', 'Ottensen, Bezirk Altona', 'Norwegischer Komponist, bekannt unter anderem für die Musik zu „Peer Gynt“.'), -- https://hamburg-strassennamen.de/item/963--griegstrasse
   ('Elfriede Land', 'weiblich', 'Elfriede-Land-Weg', 'Altona-Nord, Bezirk Altona', 'Fuhr für die Hamburger Hochbahn Straßenbahn und gehörte zu den ersten Busfahrerinnen Deutschlands.'), -- https://hamburg-strassennamen.de/item/635--elfriede-land-weg
   ('Elfriede Lohse-Wächtler', 'weiblich', 'Elfriede-Lohse-Wächtler-Weg', 'Barmbek-Süd, Bezirk Hamburg-Nord', 'Malerin, die 1940 im Rahmen der NS-Krankenmorde getötet wurde.'), -- https://hamburg-strassennamen.de/item/636--elfriede-lohse-waechtler-weg
   ('Elisabeth Flügge', 'weiblich', 'Elisabeth-Flügge-Straße', 'Alsterdorf, Bezirk Hamburg-Nord', 'Hamburger Schulleiterin, die Verfolgten des NS-Regimes half.'), -- https://hamburg-strassennamen.de/item/640--elisabeth-fluegge-strasse
   ('Elisabeth Lange', 'weiblich', 'Elisabeth-Lange-Weg', 'Langenbek, Bezirk Harburg', 'Gegnerin der NS-Diktatur, die 1944 im KZ Fuhlsbüttel starb.'), -- https://hamburg-strassennamen.de/item/641--elisabeth-lange-weg
   ('Elisabeth Thomann', 'weiblich', 'Elisabeth-Thomann-Weg', 'Bergedorf, Bezirk Bergedorf', 'Verfasste literarische Texte über ihre Heimat Bergedorf.'), -- https://hamburg-strassennamen.de/item/643--elisabeth-thomann-weg
   ('Elisabeth Will', 'weiblich', 'Elisabeth-Will-Straße', 'Ottensen, Bezirk Altona', 'Engagierte sich in der Altonaer Bezirksversammlung für Bildung und Kultur.'), -- https://hamburg-strassennamen.de/item/3234--elisabeth-will-strasse
   ('Elise Averdieck', 'weiblich', 'Elise-Averdieck-Straße', 'Borgfelde, Bezirk Hamburg-Mitte', 'Leitete das Diakonissenhaus Bethesda und schrieb Kinderbücher.'), -- https://hamburg-strassennamen.de/item/645--elise-averdieck-strasse
   ('Elly Heuss-Knapp', 'weiblich', 'Elly-Heuss-Knapp-Ring', 'Neuallermöhe, Bezirk Bergedorf', 'Sozialpolitikerin und Gründerin des Müttergenesungswerks.'), -- https://hamburg-strassennamen.de/item/650--elly-heuss-knapp-ring
   ('Elly See', 'weiblich', 'Elly-See-Straße', 'Lurup, Bezirk Altona', 'Engagierte sich im SV Lurup und gründete den Zusammenschluss der Altonaer Sportvereine mit.'), -- https://hamburg-strassennamen.de/item/651--elly-see-strasse
   ('Elsa Bauer', 'weiblich', 'Elsa-Bauer-Weg', 'Alsterdorf, Bezirk Hamburg-Nord', 'Hamburger Lehrerin, die als Jüdin vom NS-Regime verfolgt wurde.'), -- https://hamburg-strassennamen.de/item/654--elsa-bauer-weg
   ('Ernst Cordua', 'männlich', 'Corduaweg', 'Heimfeld, Bezirk Harburg', 'Arbeitete als Arzt in Harburg.'), -- https://hamburg-strassennamen.de/item/482--corduaweg
   ('Eva Rühmkorf', 'weiblich', 'Eva-Rühmkorf-Straße', 'Altona-Nord, Bezirk Altona', 'Psychologin, die sich in der Hamburger Justizbehörde mit dem Strafvollzug befasste.'), -- https://hamburg-strassennamen.de/item/728--eva-ruehmkorf-strasse
   ('Fanny David', 'weiblich', 'Fanny-David-Weg', 'Lohbrügge, Bezirk Bergedorf', 'Leitete die Wohlfahrtsstelle Barmbek und arbeitete später in der jüdischen Fürsorge.'), -- https://hamburg-strassennamen.de/item/738--fanny-david-weg
   ('Fanny Hensel', 'weiblich', 'Fanny-Mendelssohn-Platz', 'Eimsbüttel, Bezirk Eimsbüttel', 'Komponistin und Pianistin, geboren in Hamburg als Fanny Zippora Mendelssohn.'), -- https://hamburg-strassennamen.de/item/741--fanny-mendelssohn-platz
   ('Fanny Lewald', 'weiblich', 'Fanny-Lewald-Ring', 'Neuallermöhe, Bezirk Bergedorf', 'Schriftstellerin, die in ihren Romanen unter anderem die Stellung von Frauen behandelte.'), -- https://hamburg-strassennamen.de/item/740--fanny-lewald-ring
   ('Felicitas Kukuck', 'weiblich', 'Felicitas-Kukuck-Straße', 'Altona-Nord, Bezirk Altona', 'Hamburger Komponistin, die nach 1945 in Blankenese ein umfangreiches Werk schuf.'), -- https://hamburg-strassennamen.de/item/751--felicitas-kukuck-strasse
   ('Ferdinand Laeisz', 'männlich', 'Laeiszstraße', 'St. Pauli, Bezirk Hamburg-Mitte', 'Hamburger Reeder und Gründer des Ferdinand-Laeisz-Stifts.'), -- https://hamburg-strassennamen.de/item/1649--laeiszstrasse
   ('Flora Neumann', 'weiblich', 'Flora-Neumann-Straße', 'St. Pauli, Bezirk Hamburg-Mitte', 'Jüdische Widerstandskämpferin, die später an Hamburger Schulen als Zeitzeugin berichtete.'), -- https://hamburg-strassennamen.de/item/775--flora-neumann-strasse
   ('Franz Carl Friedrich Chrysander', 'männlich', 'Chrysanderstraße', 'Bergedorf, Bezirk Bergedorf', 'Erforschte das Werk des Komponisten Georg Friedrich Händel.'), -- https://hamburg-strassennamen.de/item/467--chrysanderstrasse
   ('Frieda Hertha Martha Wieking', 'weiblich', 'Frieda-Wieking-Stieg', 'Uhlenhorst, Bezirk Hamburg-Nord', 'Krankenschwester und Gewerkschafterin, die sich als Betriebsrätin engagierte.'), -- https://hamburg-strassennamen.de/item/798--frieda-wieking-stieg
   ('Friedrich von Esmarch', 'männlich', 'Esmarchstraße', 'Altona-Altstadt, Bezirk Altona', 'Arzt, der das Lazarettwesen verbesserte und das zivile Samariterwesen aufbaute.'), -- https://hamburg-strassennamen.de/item/722--esmarchstrasse
   ('Gerhard Mercator', 'männlich', 'Merkatorweg', 'Billstedt, Bezirk Hamburg-Mitte', 'Kartograf, der die Mercatorprojektion entwickelte.'), -- https://hamburg-strassennamen.de/item/1903--merkatorweg
   ('Giacomo Meyerbeer', 'männlich', 'Meyerbeerstraße', 'Rahlstedt, Bezirk Wandsbek', 'Komponierte Opern.'), -- https://hamburg-strassennamen.de/item/1913--meyerbeerstrasse
   ('Hans Scholl', 'männlich', 'Geschwister-Scholl-Straße', 'Eppendorf, Bezirk Hamburg-Nord', 'Medizinstudent und Mitgründer der Widerstandsgruppe Weiße Rose.'), -- https://geschichtswerkstatt-eppendorf.de/denkmaeler/verhoerzelle/
   ('Helene Lange', 'weiblich', 'Helene-Lange-Straße', 'Harvestehude, Bezirk Eimsbüttel', 'Pädagogin und Frauenrechtlerin, die sich für bessere Bildungschancen von Mädchen einsetzte.'), -- https://hamburg-strassennamen.de/item/1195--helene-lange-strasse
   ('Helga Feddersen', 'weiblich', 'Helga-Feddersen-Twiete', 'Altona-Nord, Bezirk Altona', 'Hamburger Schauspielerin, Autorin und Gründerin des Theaters am Holstenwall.'), -- https://hamburg-strassennamen.de/item/1154--helga-feddersen-twiete
   ('Helma Steinbach', 'weiblich', 'Helma-Steinbach-Weg', 'Horn, Bezirk Hamburg-Mitte', 'Gründete die Hamburger Konsumgenossenschaft „Produktion“ mit.'), -- https://hamburg-strassennamen.de/item/1203--helma-steinbach-weg
   ('Henry Bengelsdorf', 'männlich', 'Bengelsdorfstieg', 'Bramfeld, Bezirk Wandsbek', 'Arbeitete in Hamburg als Inspektor bei der AOK.'), -- https://hamburg-strassennamen.de/item/258--bengelsdorfstieg
   ('Herbert Pardo', 'männlich', 'Herbert-Pardo-Weg', 'Neuallermöhe, Bezirk Bergedorf', 'Hamburger Rechtsanwalt, Bürgerschaftsmitglied und Vorsitzender der portugiesisch-jüdischen Gemeinde.'), -- https://hamburg-strassennamen.de/item/1219--herbert-pardo-weg
   ('Hermann Blohm', 'männlich', 'Hermann-Blohm-Straße', 'Steinwerder, Bezirk Hamburg-Mitte', 'Schiffbauingenieur und Mitgründer der Werft Blohm & Voss.'), -- https://hamburg-strassennamen.de/item/1231--hermann-blohm-strasse
   ('Hermann Krüger', 'männlich', 'Hermann-Krüger-Platz', 'Harburg, Bezirk Harburg', 'Lehrer und Schulleiter, der das Harburger Löwenhaus für Kinder gründete.'), -- https://hamburg-strassennamen.de/item/2982--hermann-krueger-platz
   ('Hugo Groothoff', 'männlich', 'Groothoffgasse', 'Winterhude, Bezirk Hamburg-Nord', 'Hamburger Architekt.'), -- https://hamburg-strassennamen.de/item/970--groothoffgasse
   ('Ida Ehre', 'weiblich', 'Ida-Ehre-Platz', 'Hamburg-Altstadt, Bezirk Hamburg-Mitte', 'Schauspielerin, Regisseurin und langjährige Leiterin der Hamburger Kammerspiele.'), -- https://filmmuseum-hamburg.de/personen/d-g/ida-ehre.html
   ('Jens Jacob Eschels', 'männlich', 'Eschelsweg', 'Altona-Altstadt, Bezirk Altona', 'Kapitän, der zur See nach Grönland fuhr.'), -- https://hamburg-strassennamen.de/item/721--eschelsweg
   ('Joachim Jungius', 'männlich', 'Jungiusstraße', 'Neustadt, Bezirk Hamburg-Mitte', 'Mathematiker und Physiker, der das Hamburger Akademische Gymnasium leitete.'), -- https://hamburg-strassennamen.de/item/1436--jungiusstrasse
   ('Johann Amos Comenius', 'männlich', 'Comeniusplatz', 'Hohenfelde, Bezirk Hamburg-Nord', 'Pädagoge, der sich für die Ausbildung von Lehrkräften einsetzte.'), -- https://hamburg-strassennamen.de/item/476--comeniusplatz
   ('Johann Ehlert Bieber', 'männlich', 'Bieberstraße', 'Rotherbaum, Bezirk Eimsbüttel', 'Oberspritzenmeister und Leiter der Löschmannschaften beim Großen Brand von 1842.'), -- https://epub.sub.uni-hamburg.de/epub/volltexte/2013/25292/pdf/Lexikon_der_Hamburger_Feuerwehr.pdf
   ('Johann Georg Repsold', 'männlich', 'Repsoldstraße', 'St. Georg und Hammerbrook, Bezirk Hamburg-Mitte', 'Oberspritzenmeister und Gründer der Hamburger Sternwarte.'), -- https://epub.sub.uni-hamburg.de/epub/volltexte/2013/25292/pdf/Lexikon_der_Hamburger_Feuerwehr.pdf
   ('Johannes Classen', 'männlich', 'Classenstieg', 'Wellingsbüttel, Bezirk Wandsbek', 'Leitete das Hamburger Johanneum von 1864 bis 1874.'), -- https://hamburg-strassennamen.de/item/470--classenstieg
   ('Julius Vosseler', 'männlich', 'Julius-Vosseler-Straße', 'Lokstedt, Bezirk Eimsbüttel', 'Leitete den Zoologischen Garten in Hamburg.'), -- https://hamburg-strassennamen.de/item/1429--julius-vosseler-strasse
   ('Justus Brinckmann', 'männlich', 'Justus-Brinckmann-Straße', 'Bergedorf, Bezirk Bergedorf', 'Gründete und leitete das Hamburger Museum für Kunst und Gewerbe.'), -- https://hamburg-strassennamen.de/item/1441--justus-brinckmann-strasse
   ('Jürgen Fehling', 'männlich', 'Fehlinghöhe', 'Steilshoop, Bezirk Wandsbek', 'Theaterregisseur und früherer Eigentümer des Geländes.'), -- https://hamburg-strassennamen.de/item/745--fehlinghoehe
   ('Jürgen Töpfer', 'männlich', 'Jürgen-Töpfer-Straße', 'Othmarschen, Bezirk Altona', 'Mitglied der Hamburgischen Bürgerschaft und CDU-Fraktionsvorsitzender in der Bezirksversammlung Altona.'), -- https://hamburg-strassennamen.de/item/1415--juergen-toepfer-strasse
   ('Katharina Jacob', 'weiblich', 'Katharina-Jacob-Weg', 'Groß Borstel, Bezirk Hamburg-Nord', 'Lehrerin und Mitglied der Widerstandsgruppe Bästlein-Jacob-Abshagen.'), -- https://hamburg-strassennamen.de/item/1495--katharina-jacob-weg
   ('Kurt Emmerich', 'männlich', 'Kurt-Emmerich-Platz', 'Wilhelmsburg, Bezirk Hamburg-Mitte', 'Berichtete als Sportreporter im NDR-Radio.'), -- https://hamburg-strassennamen.de/item/1638--kurt-emmerich-platz
   ('Kurt-Adolf Körber', 'männlich', 'Kurt-A.-Körber-Chaussee', 'Bergedorf, Bezirk Bergedorf', 'Gründete die Hauni-Werke und wurde Hamburger Ehrenbürger.'), -- https://hamburg-strassennamen.de/item/1635--kurt-a-koerber-chaussee
   ('Käte Latzke', 'weiblich', 'Käte-Latzke-Weg', 'Neuallermöhe, Bezirk Bergedorf', 'Stenotypistin und Widerstandskämpferin, die im KZ Ravensbrück starb.'), -- https://hamburg-strassennamen.de/item/1449--kaete-latzke-weg
   ('Lazarus Ludwig Zamenhof', 'männlich', 'Zamenhofweg', 'Farmsen-Berne, Bezirk Wandsbek', 'Entwickelte die Plansprache Esperanto.'), -- https://hamburg-strassennamen.de/item/2248--zamenhofweg
   ('Leo Fall', 'männlich', 'Fallstraße', 'Rahlstedt, Bezirk Wandsbek', 'Operettenkomponist, der auch als Kapellmeister in Hamburg arbeitete.'), -- https://hamburg-strassennamen.de/item/737--fallstrasse
   ('Leonhard Euler', 'männlich', 'Eulerweg', 'Rahlstedt, Bezirk Wandsbek', 'Schweizer Mathematiker, der unter anderem in Sankt Petersburg arbeitete.'), -- https://hamburg-strassennamen.de/item/724--eulerweg
   ('Lovis Corinth', 'männlich', 'Corinthstraße', 'Othmarschen, Bezirk Altona', 'Maler und Grafiker.'), -- https://hamburg-strassennamen.de/item/483--corinthstrasse
   ('Margaretha Rothe', 'weiblich', 'Margaretha-Rothe-Weg', 'Niendorf, Bezirk Eimsbüttel', 'Hamburger Medizinstudentin und Mitglied der Weißen Rose Hamburg.'), -- https://hamburg-strassennamen.de/item/1815--margaretha-rothe-weg
   ('Margaretha Treuge', 'weiblich', 'Margaretha-Treuge-Weg', 'Ohlsdorf, Bezirk Hamburg-Nord', 'Leitete die Soziale Frauenschule in Hamburg und gründete den Hamburger Frauenring mit.'), -- https://hamburg-strassennamen.de/item/1816--margaretha-treuge-weg
   ('Marianne Timm', 'weiblich', 'Marianne-Timm-Weg', 'Rothenburgsort, Bezirk Hamburg-Mitte', 'Theologin und erste Hamburger Pastorin, die von der Kanzel predigen durfte.'), -- https://hamburg-strassennamen.de/item/1823--marianne-timm-weg
   ('Marie Bautz', 'weiblich', 'Marie-Bautz-Weg', 'Farmsen-Berne, Bezirk Wandsbek', 'Arbeitete in einer Fabrik und vertrat später die SPD in der Hamburgischen Bürgerschaft.'), -- https://hamburg-strassennamen.de/item/2289--marie-bautz-weg
   ('Marie-Anna Jonas', 'weiblich', 'Marie-Jonas-Platz', 'Eppendorf, Bezirk Hamburg-Nord', 'Hamburger Ärztin, die als Jüdin deportiert und in Auschwitz ermordet wurde.'), -- https://hamburg-strassennamen.de/item/1827--marie-jonas-platz
   ('Matthias Claudius', 'männlich', 'Claudiusstraße', 'Marienthal, Bezirk Wandsbek', 'Dichter und Verfasser des Abendlieds „Der Mond ist aufgegangen“.'), -- https://hamburg-strassennamen.de/item/473--claudiusstrasse
   ('Maud Hester von Ossietzky', 'weiblich', 'Ossietzkystraße', 'Jenfeld, Bezirk Wandsbek', 'Frauenrechtlerin, die die Zeitschrift „Die Weltbühne“ nach dem Krieg wiederbegründete.'), -- https://www.hamburg.de/521446
   ('Nikolaus Falck', 'männlich', 'Falckweg', 'Othmarschen, Bezirk Altona', 'Jurist und Erforscher der schleswig-holsteinischen Rechtsgeschichte.'), -- https://hamburg-strassennamen.de/item/735--falckweg
   ('Ottmar Mergenthaler', 'männlich', 'Mergenthalerweg', 'Eidelstedt, Bezirk Eimsbüttel', 'Entwickelte die Linotype-Setzmaschine für den Druck.'), -- https://hamburg-strassennamen.de/item/1902--mergenthalerweg
   ('Otto Meyerhof', 'männlich', 'Meyerhofstraße', 'Osdorf, Bezirk Altona', 'Biochemiker und Träger des Nobelpreises für Medizin.'), -- https://hamburg-strassennamen.de/item/1915--meyerhofstrasse
   ('Peter Schulz', 'männlich', 'Peter-Schulz-Platz', 'Hamburg-Altstadt, Bezirk Hamburg-Mitte', 'Jurist, Hamburger Bürgermeister und Präsident der Bürgerschaft.'), -- https://hamburg-strassennamen.de/item/3366--peter-schulz-platz
   ('Philipp Otto Runge', 'männlich', 'Rungestieg', 'Barmbek-Nord, Bezirk Hamburg-Nord', 'Maler der Romantik.'), -- https://hamburg-strassennamen.de/item/2527--rungestieg
   ('Ralph Benatzky', 'männlich', 'Benatzkyweg', 'Rahlstedt, Bezirk Wandsbek', 'Komponierte Operetten, darunter „Im weißen Rössl“.'), -- https://hamburg-strassennamen.de/item/256--benatzkyweg
   ('Ricarda Huch', 'weiblich', 'Ricarda-Huch-Ring', 'Neuallermöhe, Bezirk Bergedorf', 'Schriftstellerin und Historikerin, die auch Gedichte und Erzählungen veröffentlichte.'), -- https://hamburg-strassennamen.de/item/2435--ricarda-huch-ring
   ('Salomon Heine', 'männlich', 'Salomon-Heine-Weg', 'Eppendorf, Bezirk Hamburg-Nord', 'Hamburger Bankier und Onkel des Dichters Heinrich Heine.'), -- https://hamburg-strassennamen.de/item/2691--salomon-heine-weg
   ('Siegfried Detlev Bendixen', 'männlich', 'Bendixensweg', 'Barmbek-Nord, Bezirk Hamburg-Nord', 'Maler, der unter anderem in Hamburg und London arbeitete.'), -- https://hamburg-strassennamen.de/item/257--bendixensweg
   ('Sophie Scholl', 'weiblich', 'Geschwister-Scholl-Straße', 'Eppendorf, Bezirk Hamburg-Nord', 'Studentin und Mitglied der Widerstandsgruppe Weiße Rose.'), -- https://geschichtswerkstatt-eppendorf.de/denkmaeler/verhoerzelle/
   ('Stefan Zweig', 'männlich', 'Stefan-Zweig-Straße', 'Bramfeld, Bezirk Wandsbek', 'Österreichischer Schriftsteller und Verfasser der „Schachnovelle“.'), -- https://hamburg-strassennamen.de/item/2905--stefan-zweig-strasse
   ('Thomas Herbst', 'männlich', 'Herbstsweg', 'Barmbek-Nord, Bezirk Hamburg-Nord', 'Hamburger Maler.'), -- https://hamburg-strassennamen.de/item/1225--herbstsweg
   ('Traute Lafrenz', 'weiblich', 'Traute-Lafrenz-Straße', 'Groß Borstel und Alsterdorf, Bezirk Hamburg-Nord', 'Ärztin und Mitglied der Widerstandsgruppe Weiße Rose.'), -- https://hamburg-strassennamen.de/item/3569--traute-lafrenz-strasse
   ('Walter Bärsch', 'männlich', 'Walter-Bärsch-Weg', 'Groß Borstel, Bezirk Hamburg-Nord', 'Leitete den Hamburger schulpsychologischen Dienst und war Präsident des Deutschen Kinderschutzbundes.') -- https://hamburg-strassennamen.de/item/2569--walter-baersch-weg
$$;

create or replace function traumasim_private.draw_patient_identity(p_session uuid)
returns jsonb language sql volatile set search_path = '' as $$
 select jsonb_build_object('name', candidate.full_name, 'gender', candidate.gender,
   'age', 16 + floor(random() * 57)::integer, 'name_source', candidate.street,
   'name_locality', candidate.locality, 'name_background', candidate.background)
 from traumasim_private.patient_name_catalog() candidate
 order by exists (
   select 1 from public.traumasim_patients p
   where p.session_id = p_session and p.identity_profile->>'name' = candidate.full_name
 ), random()
 limit 1;
$$;

create or replace function traumasim_private.assign_patient_identity()
returns trigger language plpgsql set search_path = '' as $$
begin
 -- Serialize draws for the same exercise, including multi-patient inserts.
 perform 1 from public.traumasim_sessions s where s.id = new.session_id for update;
 new.identity_profile := traumasim_private.draw_patient_identity(new.session_id);
 return new;
end;
$$;

create or replace trigger traumasim_assign_patient_identity
before insert on public.traumasim_patients
for each row execute function traumasim_private.assign_patient_identity();

do $backfill$
declare
 patient record;
begin
 for patient in select id, session_id from public.traumasim_patients
   where identity_profile is null order by session_id, patient_key loop
   update public.traumasim_patients
   set identity_profile = traumasim_private.draw_patient_identity(patient.session_id)
   where id = patient.id;
 end loop;
end;
$backfill$;
alter table public.traumasim_patients alter column identity_profile set not null;

-- Add street context to previously assigned profiles without drawing names or ages again.
update public.traumasim_patients p
set identity_profile = p.identity_profile || jsonb_build_object(
 'name_locality', n.locality, 'name_background', n.background)
from traumasim_private.patient_name_catalog() n
where p.identity_profile->>'name' = n.full_name
 and (p.identity_profile->>'name_locality' is distinct from n.locality
   or p.identity_profile->>'name_background' is distinct from n.background);


insert into traumasim_private.models values ('vu-baum', 'fahrer', $model${"nibpFastCycle":true,"secret":"Verdacht auf Becken- und Oberschenkelverletzung mit innerer Blutung.","points":[{"t":0,"s":125,"d":80,"h":95,"r":20,"o":98,"g":15},{"t":5,"s":120,"d":75,"h":105,"r":23,"o":97,"g":15},{"t":10,"s":105,"d":65,"h":118,"r":26,"o":97,"g":15},{"t":15,"s":90,"d":55,"h":130,"r":29,"o":96,"g":14},{"t":20,"s":75,"d":45,"h":145,"r":32,"o":95,"g":12},{"t":25,"s":65,"d":40,"h":152,"r":34,"o":93,"g":9}],"condition":["Wach, orientiert, starke Schmerzen im Bein.","Blass, unruhig, Schwindel und Durst.","Kaltschweißig, schwacher Radialispuls, zunehmend verwirrt.","Bewusstseinsgetrübt, kaum adäquate Antworten."]}$model$)
on conflict (case_key, patient_key) do update set model = excluded.model;
insert into traumasim_private.models values ('vu-baum', 'beifahrer', $model${"secret":"Übungsannahme: Thoraxprellung ohne initiale vitale Bedrohung; weiterer Verlauf zunächst stabil.","points":[{"t":0,"s":130,"d":80,"h":90,"r":22,"o":97,"g":15},{"t":5,"s":130,"d":80,"h":92,"r":22,"o":97,"g":15},{"t":10,"s":128,"d":78,"h":94,"r":23,"o":97,"g":15},{"t":15,"s":128,"d":78,"h":96,"r":23,"o":97,"g":15},{"t":20,"s":125,"d":75,"h":98,"r":24,"o":96,"g":15},{"t":25,"s":125,"d":75,"h":98,"r":24,"o":96,"g":15}],"condition":["Wach, orientiert, Schmerzen beim tiefen Einatmen.","Weiterhin ansprechbar, atmet etwas schneller.","Weiterhin ansprechbar, Schmerzen im Brustkorb.","Weiterhin wach und orientiert."]}$model$)
on conflict (case_key, patient_key) do update set model = excluded.model;

-- Qualify pgcrypto with the actual extension schema and pin every function's search path.
do $install$
declare
 crypto_schema text;
begin
 select n.nspname into strict crypto_schema
 from pg_catalog.pg_extension e
 join pg_catalog.pg_namespace n on n.oid = e.extnamespace
 where e.extname = 'pgcrypto';

 execute format($fn$
  create or replace function traumasim_private.patient_code(p_session uuid, p_patient text, p_signing_key uuid)
  returns text language sql immutable strict set search_path = '' as $body$
    select p_session::text || '.' || encode(%I.hmac(p_patient, p_signing_key::text, 'sha256'), 'hex');
  $body$;
 $fn$, crypto_schema);
 execute format($fn$
  create or replace function traumasim_private.new_share_token()
  returns text language sql volatile set search_path = '' as $body$
    select encode(%I.gen_random_bytes(32), 'hex');
  $body$;
 $fn$, crypto_schema);
end
$install$;

-- Keep exercise credentials distinct from individual patient credentials.
create or replace function traumasim_private.exercise_code(p_session uuid, p_case text, p_signing_key uuid)
returns text language sql immutable strict set search_path = '' as $$
 select p_session::text || '.j' || split_part(
   traumasim_private.patient_code(p_session, 'exercise:' || p_case, p_signing_key), '.', 2
 );
$$;

create or replace function traumasim_private.preview_code(p_session uuid, p_patient text, p_signing_key uuid)
returns text language sql immutable strict set search_path = '' as $$
 select p_session::text || '.p' || split_part(
   traumasim_private.patient_code(p_session, 'preview:' || p_patient, p_signing_key), '.', 2
 );
$$;

create or replace function traumasim_private.join_exercise(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 exercise public.traumasim_sessions%rowtype;
begin
 if p_code is null or p_code !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.j[0-9a-f]{64}$' then
   raise exception using errcode = '42501', message = 'Übungszugang ungültig oder abgelaufen';
 end if;

 select s.* into exercise from public.traumasim_sessions s
 where s.id = split_part(p_code, '.', 1)::uuid and s.trainer_id is not null
   and s.inactive_at is null and s.expires_at > clock_timestamp();
 if not found or sha256(convert_to(traumasim_private.exercise_code(exercise.id, exercise.case_key, exercise.signing_key), 'UTF8'))
       <> sha256(convert_to(p_code, 'UTF8')) then
   raise exception using errcode = '42501', message = 'Übungszugang ungültig oder abgelaufen';
 end if;

 return jsonb_build_object('case', exercise.case_key, 'expires_at', exercise.expires_at);
end;
$$;

create or replace function traumasim_private.elapsed(
 p_started timestamptz, p_paused timestamptz, p_pause_seconds numeric, p_now timestamptz
) returns numeric language sql immutable set search_path = '' as $$
 select case when p_started is null then 0
   else greatest(0, extract(epoch from (coalesce(p_paused, p_now) - p_started)) - p_pause_seconds) end;
$$;

create or replace function traumasim_private.patient_duration(p_model jsonb)
returns integer language sql immutable set search_path = '' as $$
 select case when p_model->'progression'->>'to' = 'black'
   then (p_model->'progression'->>'at_seconds')::integer else 2700 end;
$$;

create or replace function traumasim_private.vitals(p_model jsonb, p_elapsed numeric)
returns jsonb language sql immutable strict set search_path = '' as $$
 -- The second curve point marks the selected transition for scripted profiles.
 with transition as (
   select (p_model->'progression'->>'at_seconds')::numeric as at_seconds
 ), curve as (
   select case when at_seconds is null then least(p_elapsed, 1500)
     when p_model->'terminal_curve' = 'true'::jsonb then least(1500, p_elapsed * 1500 / at_seconds)
     when p_elapsed <= at_seconds then p_elapsed * 300 / at_seconds
     else least(1500, 300 + (p_elapsed - at_seconds) * 1200
       / (traumasim_private.patient_duration(null) - at_seconds)) end as seconds
   from transition
 ), frame as (
   select seconds, least(4, floor(seconds / 300)::integer) as i from curve
 )
 select jsonb_object_agg(k, round(a + (b - a) * (seconds / 300 - i) + case
   when phase is null then 0
   when k = 'h' then (1.4 * sin(2 * pi() * phase / 31) + 0.6 * sin(2 * pi() * phase / 67))::numeric
   when k = 'r' then (1.15 * sin(2 * pi() * phase / 33))::numeric
   else 0 end))
 from frame
 -- Use the shared exercise clock and a fixed offset per car occupant.
 cross join lateral (select p_elapsed
   + (p_model->>'car_number')::integer * 13
   + (p_model->>'car_patient_number')::integer * 7 as phase) movement
 cross join unnest(array['s','d','h','r','o','g']) as fields(k)
 cross join lateral (
   select (p_model->'points'->i->>k)::numeric as a,
          (p_model->'points'->(i + 1)->>k)::numeric as b
 ) as points;
$$;

create or replace function traumasim_private.patient_category(
 p_model jsonb, p_patient text, p_custom boolean, p_elapsed numeric, p_vitals jsonb
) returns text language sql immutable set search_path = '' as $$
 select case
   when p_model->'unaffected' = 'true'::jsonb then 'unaffected'
   when p_model->'affected' = 'true'::jsonb then 'affected'
   when p_model->'black' = 'true'::jsonb then 'black'
   when p_model->'progression'->>'from' is not null then case
     when p_elapsed >= (p_model->'progression'->>'at_seconds')::integer then p_model->'progression'->>'to'
     else p_model->'progression'->>'from' end
   when p_model->>'car_profile' = 'minor' then 'green'
   when p_model->>'car_profile' = 'urgent' then 'yellow'
   when p_model->>'car_profile' = 'critical' then 'red'
   -- Historical exercise rule for models without a scripted or named category.
   when (p_patient = 'fahrer' or p_custom)
     and ((p_vitals->>'s')::integer < 100 or (p_vitals->>'g')::integer < 15 or (p_vitals->>'h')::integer >= 120)
     then 'red'
   when p_model->'walkable' = 'true'::jsonb then 'green'
   else 'yellow' end;
$$;

create or replace function traumasim_private.station_story(p_model jsonb, p_patient text, p_category text, p_gcs integer)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
 kind text := coalesce(p_model->>'station_kind', 'car');
 access_code text := p_model->>'car_entrapment';
 seat text := coalesce(p_model->>'car_seat', case (regexp_match(p_model->>'name', ' · ([^·]+)$'))[1]
   when 'Fahrerplatz' then 'driver' when 'Fahrer' then 'driver'
   when 'Beifahrerplatz' then 'front' when 'Beifahrer' then 'front'
   when 'hinten links' then 'rear-left' when 'hinten Mitte' then 'rear-center' when 'hinten rechts' then 'rear-right'
 end);
 profile text := coalesce(p_model->>'car_profile', case
   when p_model->'affected' = 'true'::jsonb then 'affected'
   when p_model->'black' = 'true'::jsonb then 'black'
   when p_model->'progression'->>'to' = 'yellow' then 'green-yellow'
   when p_model->'progression'->>'to' = 'red' then 'urgent-red'
   when p_model->'progression'->>'to' = 'black' then 'red-ex'
   when p_model->'walkable' = 'true'::jsonb then 'minor'
   when p_model->'nibpFastCycle' = 'true'::jsonb then 'critical'
   else 'urgent' end);
 legacy_story text := p_model->>'story';
 legacy_default text;
 additional text := nullif(p_model->>'car_injury', '');
 object_type text := p_model->>'object_type';
 object_name text;
 object_place text;
 limb text;
 seat_description text;
 access_description text;
 pain_site text;
 blocked boolean;
 findings text;
 condition text;
 reason text;
begin
 if p_model is null or not (p_patient like any (array['car-%', 'truck-%', 'object-%'])) then
   return null;
 end if;
 if p_category = 'unaffected' then
   return jsonb_build_object('story','Ich habe den Unfall gesehen und helfe hier mit. Mir geht es gut.',
     'condition','Ruhig, ansprechbar und ohne Beschwerden. Hilft vor Ort mit.',
     'reason','Anwesend und hilfsbereit, ohne eigenen Unterstützungsbedarf.', 'additional', additional);
 end if;

 if kind = 'object' then
   object_name := case object_type
     when 'beam' then 'einem Betonträger' when 'skip' then 'einer Mulde'
     when 'car' then 'einem Pkw' when 'car-bike' then 'einem Pkw'
     when 'truck' then 'einem Lkw' when 'bus' then 'einem Bus' when 'machine' then 'einer Maschine'
   end;
   object_place := case p_model->>'object_position'
     when 'under' then 'unter ' || object_name
       || case when object_type = 'car-bike' then ' neben einem Fahrrad' else '' end
     when 'between' then 'zwischen ' || object_name
       || case when object_type = 'car-bike' then ' und einem Fahrrad' else ' und einem Hindernis' end
   end;
   limb := case access_code
     when 'left-arm' then 'dem linken Arm' when 'right-arm' then 'dem rechten Arm' when 'both-arms' then 'beiden Armen'
     when 'left-leg' then 'dem linken Bein' when 'right-leg' then 'dem rechten Bein' when 'both-legs' then 'beiden Beinen'
   end;
   access_description := case when limb is not null and object_place is not null
     then format('Die Person ist mit %s %s eingeklemmt.', limb, object_place)
     else p_model->>'intro' end;
   pain_site := case access_code
     when 'both-arms' then 'an beiden Armen' when 'both-legs' then 'an beiden Beinen'
     else 'am ' || substring(limb from 5) end;
 else
   if access_code is null then
     access_code := case
       when p_model->>'intro' like '%eingeschlossen, Ausstieg versperrt.' then 'enclosed'
       when p_model->>'intro' like '%Tür und B-Säule eingeklemmt.' then 'door'
       when p_model->>'intro' like '%im deformierten Fußraum eingeklemmt.' then 'footwell'
       when p_model->>'intro' like '%zwischen Sitz und Armaturenbrett eingeklemmt.' then 'dashboard'
       when p_model->>'intro' like '%von Dach und Sitz eingeklemmt.' then 'roof'
       else 'none' end;
   end if;
   seat_description := case seat
     when 'driver' then 'Die Person sitzt auf dem Fahrerplatz.'
     when 'front' then 'Die Person sitzt auf dem Beifahrerplatz.'
     when 'rear-left' then 'Die Person sitzt hinten links.'
     when 'rear-center' then 'Die Person sitzt hinten in der Mitte.'
     when 'rear-right' then 'Die Person sitzt hinten rechts.'
   end;
   access_description := case access_code
     when 'none' then 'Die Person ist frei zugänglich.'
     when 'enclosed' then 'Der Ausstieg ist versperrt. Die Person ist eingeschlossen.'
     when 'door' then case when kind = 'truck'
       then 'Die Person ist im Bereich von Tür und Kabinenrahmen eingeklemmt.'
       else 'Die Person ist im Bereich von Tür und B-Säule eingeklemmt.' end
     when 'footwell' then 'Ein Bein ist im deformierten Fußraum eingeklemmt.'
     when 'dashboard' then case when seat in ('driver', 'front')
       then 'Die Person ist zwischen Sitz und Armaturenbrett eingeklemmt.'
       else 'Die Person ist im Bereich der hinteren Sitzreihe am verformten Vordersitz eingeklemmt.' end
     when 'roof' then 'Die Person ist im Bereich von Dach und Sitz eingeklemmt.'
     else p_model->>'intro' end;
   pain_site := case access_code
     when 'footwell' then 'am betroffenen Bein'
     when 'dashboard' then 'im Bereich der Beine'
     when 'door' then 'an der Seite zur Tür'
     when 'roof' then 'im Schulterbereich'
     else case seat when 'driver' then 'am Unterarm' when 'front' then 'am Handgelenk' else 'am Unterschenkel' end
   end;
 end if;
 blocked := kind = 'object' or access_code is distinct from 'none';

 -- Original Pkw records did not distinguish built-in descriptions from authored text.
 if not (p_model ? 'car_injury') then
   legacy_default := case profile
     when 'affected' then 'Keine Verletzung in dieser Übungsrolle. Die Person ist aufgewühlt.'
     when 'black' then 'Die Person reagiert nicht auf Ansprache.'
     when 'minor' then 'Die Person ist orientiert und klagt über eine schmerzhafte Prellung.'
     when 'urgent' then 'Die Person klagt über starke Schmerzen an einer Extremität. Verdacht auf eine Fraktur.'
     when 'urgent-red' then 'Die Person ist zunächst orientiert und klagt über Schmerzen nach einem Anprall.'
     when 'green-yellow' then 'Beim Aufprall ist mein Unterschenkel gegen den Sitz vor mir gestoßen. Ein paar Schritte gingen noch, aber es tut weh.'
     else 'Die Person ist blass, antwortet verzögert und wirkt zunehmend benommen.' end;
   additional := nullif(nullif(legacy_story, legacy_default), '');
 end if;
 -- Leave the injury site open when the trainer supplied an explicit description.
 pain_site := case when additional is not null or pain_site is null then '' else ' ' || pain_site end;

 if p_category = 'black' then
   condition := case when profile = 'red-ex' then 'Keine Reaktion mehr auf Ansprache.' else 'Keine Reaktion auf Ansprache.' end;
   findings := case when profile = 'red-ex'
     then 'Die Person, die zuvor noch reagiert hat, zeigt auf Ansprache keine erkennbare Reaktion mehr.'
     else 'Die Person zeigt auf Ansprache keine erkennbare Reaktion.' end
     || ' Es sind keine Atembewegungen erkennbar.';
   reason := 'Im Übungsmodell verstorben';
 elsif profile = 'affected' then
   condition := 'Ansprechbar und aufgewühlt. Keine Verletzung in dieser Übungsrolle.';
   findings := case when blocked
     then 'Die Person ist aufgewühlt und bittet darum, aus der Lage befreit zu werden. Sie gibt keine Verletzung an.'
     else 'Die Person ist aufgewühlt, möchte wissen, was passiert ist, und gibt keine Verletzung an.' end;
   if kind = 'object' then
     findings := 'Der enge Spalt hält die Person fest. ' || findings;
   end if;
   reason := 'Unverletzt, aufgewühlt und betreuungsbedürftig';
 elsif profile = 'minor' or (profile = 'green-yellow' and p_category = 'green') then
   condition := 'Wach und orientiert. Leichte Schmerzen.';
   findings := format('Die Person antwortet klar und berichtet über leichte Schmerzen%s.', pain_site);
   if profile = 'green-yellow' and not blocked then
     findings := findings || ' Anfangs kann sie den betroffenen Bereich noch vorsichtig bewegen.';
   end if;
   reason := case when blocked then 'Im Übungsmodell leicht verletzt. Bewegung durch die Lage behindert. Nachsichtung vorgesehen.'
     else 'Im Übungsmodell leicht verletzt. Nachsichtung vorgesehen.' end;
 elsif profile in ('urgent', 'green-yellow') or (profile = 'urgent-red' and p_category = 'yellow') then
   condition := case profile when 'green-yellow' then 'Wach. Schmerzen nehmen zu, Bewegung schmerzt deutlich.'
     else 'Wach und orientiert. Deutliche Schmerzen.' end;
   findings := case profile
     when 'green-yellow' then format('Die Schmerzen%s haben deutlich zugenommen. Die Person schont den betroffenen Bereich.', pain_site)
     when 'urgent-red' then format('Die Person antwortet klar und klagt über Schmerzen%s.', pain_site)
       || case when additional is null then ' Sie berichtet auch über Beschwerden am Rumpf.' else '' end
     else format('Die Person klagt über starke Schmerzen%s und vermeidet Bewegungen im betroffenen Bereich.', pain_site)
       || case when additional is null then ' Es zeigt sich eine Schwellung.' else '' end
   end;
   reason := 'Schwer verletzt, ohne erkennbare vitale Bedrohung (Übungsmodell)';
 else
   condition := case profile when 'urgent-red' then 'Zunehmend blass und benommen. Antwortet verzögert.'
     else 'Blass und benommen. Reagiert verzögert auf Ansprache.' end;
   findings := case profile
     when 'urgent-red' then 'Die Person wird blass und kaltschweißig. Sie antwortet langsamer als zu Beginn.'
       || case when additional is null then ' Die Beschwerden am Rumpf haben zugenommen.' else '' end
     else 'Die Person ist blass und reagiert verzögert auf Ansprache.'
       || case when additional is null then ' Am Rumpf sind zusätzlich Anprallspuren zu sehen.'
          else '' end
   end;
   if p_gcs <= 8 then
     condition := 'Stark bewusstseinsgetrübt. Keine verständliche Auskunft.';
     findings := 'Die Person ist blass und reagiert nur schwach. Eine verständliche Antwort ist nicht zu erhalten.';
   elsif p_gcs <= 12 then
     condition := 'Bewusstsein deutlich getrübt. Nur kurze, unklare Reaktionen.';
     findings := 'Die Person ist blass und kaltschweißig. Auf Ansprache kommen nur kurze, unklare Reaktionen.';
   elsif p_gcs = 15 then
     condition := 'Wach und orientiert. Blass und kaltschweißig.';
     findings := 'Die Person antwortet noch zusammenhängend, wirkt aber blass und kaltschweißig.';
   end if;
   reason := 'Kritischer Verlauf der Übungsrolle mit Kreislaufauffälligkeiten.';
 end if;
 return jsonb_build_object('story', concat_ws(' ', seat_description, access_description, findings),
   'condition', condition, 'reason', reason, 'additional', additional);
end;
$$;

-- Historical callers omit the observation time (print/initial state).
create or replace function traumasim_private.station_story(p_model jsonb, p_patient text, p_category text)
returns jsonb language sql immutable set search_path = '' as $$
 select traumasim_private.station_story(p_model, p_patient, p_category,
   (p_model->'points'->(case when p_model->'progression'->>'to' = p_category then 1 else 0 end)->>'g')::int);
$$;

revoke all on function traumasim_private.station_story(jsonb,text,text,integer) from public, anon, authenticated;

-- xABCDE summaries are part of the exercise model. Never interpret free text as a confirmed finding.
-- Manual changes belong to the patient run. Sampling at a past cuff time must
-- return the category that was active then, including switches back to automatic.
create or replace function traumasim_private.manual_category_at(p_state jsonb, p_seconds numeric)
returns text language sql immutable set search_path = '' as $$
 select nullif(case when p_seconds is null then p_state #>> '{category_changes,-1,category}'
   else (select change->>'category'
     from jsonb_array_elements(p_state->'category_changes') with ordinality as events(change,seq)
     where (change->>'at')::numeric <= p_seconds order by seq desc limit 1) end, 'automatic');
$$;

create or replace function traumasim_private.live_vitals(p_model jsonb, p_manual text, p_seconds numeric)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
 sample record;
 phase numeric := p_seconds + coalesce((p_model->>'car_number')::integer,0)*13
   + coalesce((p_model->>'car_patient_number')::integer,0)*7;
begin
 if p_manual is null then return traumasim_private.vitals(p_model, p_seconds); end if;
 if p_manual in ('unaffected','affected','black') then return null; end if;
 -- Reference frames of the built-in minor, urgent and critical exercise profiles.
 select * into strict sample from (values
   ('green',125,80,86,17,98,15), ('yellow',125,80,103,22,98,15), ('red',94,62,122,26,98,14)
 ) as profiles(category,s,d,h,r,o,g) where profiles.category=p_manual;
 return jsonb_build_object('s',sample.s,'d',sample.d,'o',sample.o,'g',sample.g,
   'h',round(sample.h + 1.4*sin(2*pi()*phase/31) + 0.6*sin(2*pi()*phase/67)),
   'r',round(sample.r + 1.15*sin(2*pi()*phase/33)));
end;
$$;

-- Reuse station descriptions and survey generation with the effective profile.
-- Never persist this overlay into the scenario, print model or template.
create or replace function traumasim_private.live_model(p_model jsonb, p_manual text)
returns jsonb language sql immutable set search_path = '' as $$
 select case when p_manual is null then p_model else
   (p_model - 'progression' - 'builtin_voice_stages') || jsonb_build_object(
     'manual_category',p_manual,'unaffected',p_manual='unaffected','affected',p_manual='affected','black',p_manual='black',
     'car_profile',case p_manual when 'green' then 'minor' when 'yellow' then 'urgent' when 'red' then 'critical' else p_manual end,
     'car_injury',case when p_manual not in ('black','unaffected','affected') then p_model->'car_injury' end)
   end;
$$;

create or replace function traumasim_private.manual_voice(p_live_model jsonb, p_patient text)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
 category text := p_live_model->>'manual_category';
 station jsonb;
 condition text;
 story text;
begin
 if category is null then return null; end if;
 station := traumasim_private.station_story(p_live_model,p_patient,category,
   case category when 'red' then 14 when 'black' then 3 else 15 end);
 if station is not null then
   story := concat_ws(E'\n\n',station->>'story','Ergänzende Fallinformation: ' || (station->>'additional'));
   condition := station->>'condition';
 else
   select v.story,v.condition into strict story,condition from (values
     ('green','Ich bin wach. Ich habe leichte Beschwerden und kann euch sagen, was passiert ist.','Wach und orientiert. Die Person antwortet klar.'),
     ('yellow','Ich habe starke Schmerzen. Könnt ihr bei mir bleiben?','Wach und ansprechbar. Die Person klagt über deutliche Beschwerden.'),
     ('red','Mir ist schwindelig … Bleibt bitte hier.','Blass und kaltschweißig. Die Person antwortet verzögert.'),
     ('unaffected','Ich habe den Unfall gesehen und helfe hier mit. Mir geht es gut.','Ruhig, ansprechbar und ohne Beschwerden. Hilft vor Ort mit.'),
     ('affected','Was ist passiert? Bitte bleibt bei mir.','Aufgewühlt und ansprechbar. Die Person gibt keine Verletzung an.'),
     ('black','Die Person gibt keine Antwort.','Keine Reaktion auf Ansprache. Keine Atembewegungen erkennbar.')
   ) as v(category,story,condition) where v.category=p_live_model->>'manual_category';
 end if;
 return jsonb_build_object('story',story,'questions',null,'intro','','condition',condition);
end;
$$;

revoke all on function traumasim_private.manual_category_at(jsonb,numeric),
 traumasim_private.live_vitals(jsonb,text,numeric), traumasim_private.live_model(jsonb,text),
 traumasim_private.manual_voice(jsonb,text) from public, anon, authenticated;

create or replace function traumasim_private.primary_survey(
 p_model jsonb, p_patient text, p_category text, p_vitals jsonb, p_bp jsonb
) returns jsonb language plpgsql immutable set search_path = '' as $$
declare
 bus_seat text := case when p_patient ~ '^bus-(5|10)-[0-9]{2}$' then split_part(p_patient, '-', 3) end;
 profile text := coalesce(p_model->>'car_profile', case p_model->'progression'->>'to'
   when 'yellow' then 'green-yellow' when 'red' then 'urgent-red' when 'black' then 'red-ex'
 end);
 station boolean := p_patient like any (array['car-%', 'truck-%', 'object-%']);
 gcs integer := (p_vitals->>'g')::integer;
 pulse integer := (p_vitals->>'h')::integer;
 systolic integer := (p_bp->>'s')::integer;
 x_finding text := 'Keine kritische äußere Blutung im Fallprofil beschrieben.';
 a_finding text := 'Atemweg und HWS-Befund sind im Fallprofil nicht gesondert beschrieben.';
 b_finding text;
 c_finding text;
 d_finding text;
 e_finding text;
 focus text[] := '{}';
 risks text[] := '{}';
begin
 if p_model is null or p_category='unaffected' then return null; end if;

 if p_category = 'black' then
   b_finding := 'Keine Atembewegungen erkennbar.';
   c_finding := 'Kein Kreislauf im Übungsmodell dargestellt.';
   d_finding := 'Keine Reaktion auf Ansprache.';
   focus := array['B', 'C', 'D'];
 elsif p_category = 'affected' then
   b_finding := 'Keine Atembeschwerden im Fallprofil beschrieben.';
   c_finding := 'Keine Kreislaufbeschwerden im Fallprofil beschrieben.';
   d_finding := 'Ansprechbar und orientiert. Wirkt aufgewühlt.';
   e_finding := 'Unverletzt betroffen. Betreuung steht im Vordergrund.';
   focus := array['E'];
 else
   b_finding := format('AF %s/min · SpO₂ %s %%', p_vitals->>'r', p_vitals->>'o');
   c_finding := concat_ws(' · ', format('Puls %s/min', pulse),
     case when systolic is not null then format('letzter Blutdruck %s/%s mmHg', systolic, p_bp->>'d') end);
   d_finding := format('GCS %s', gcs);
   if gcs < 15 then focus := array_append(focus, 'D'); end if;
   if gcs <= 12 then
     risks := array_append(risks, 'A · Bei weiterer Bewusstseinseintrübung kann der Atemweg gefährdet werden.');
   end if;
 end if;

 if p_model ? 'manual_category' and p_category in ('affected','black') then
   -- Keep this role's findings independent of injuries from its scheduled profile.
   null;
 elsif p_patient = 'fahrer' then
   e_finding := 'Linkes Bein im Fußraum eingeklemmt, am Oberschenkel sichtbar deformiert.';
   focus := focus || array['C', 'E'];
   risks := array_append(risks, 'C · Fortschreitender Blutverlust mit zunehmender Kreislaufverschlechterung.');
 elsif p_patient = 'beifahrer' then
   b_finding := 'Schmerzen beim tiefen Einatmen. ' || b_finding;
   e_finding := 'Druckschmerz im Bereich der Rippen.';
   focus := array['B', 'E'];
   risks := array_append(risks, 'B · Schmerzen können die Atemtiefe einschränken.');
 elsif bus_seat is not null and p_category not in ('affected', 'black') then
   e_finding := case bus_seat
     when '01' then 'Schmerz an der linken Schulter, Person gehfähig.'
     when '02' then 'Platzwunde an der Stirn und Kopfschmerzen.'
     when '03' then 'Linker Unterarm schmerzhaft, geschwollen und sichtbar verformt.'
     when '04' then 'Anprall an einer Sitzlehne mit Bauchbeschwerden. Äußerlich kaum Verletzungen sichtbar.'
     when '06' then 'Rechtes Knie schmerzhaft, aber belastbar.'
     when '07' then 'Linkes Sprunggelenk geschwollen. Auftreten ist nicht möglich.'
     when '08' then 'Schmerzen an der rechten Schulter, Arm in Schonhaltung.'
     when '09' then 'Seitlicher Druckschmerz an der Hüfte. Person gehfähig.'
     when '10' then 'Schmerzhafter Finger nach Einklemmung am Sitz.'
   end;
   if p_model ? 'manual_category' and p_category <> 'green' then
     e_finding := replace(e_finding, 'Person gehfähig.', 'Mobilität vor Ort prüfen.');
   end if;
   focus := focus || array['E'];
   if bus_seat = '02' then
     d_finding := case when p_model ? 'builtin_voice_stages' and gcs = 13
       then 'Öffnet die Augen auf Ansprache, antwortet verwirrt, folgt Aufforderungen (E3/V4/M6). '
       when p_model ? 'builtin_voice_stages' and gcs = 12
       then 'Öffnet die Augen auf Ansprache, äußert einzelne Wörter, folgt Aufforderungen (E3/V3/M6). '
       else '' end || d_finding;
     focus := focus || array['D'];
     risks := array_append(risks, 'D · Die Bewusstseinslage kann sich nach dem Kopfaufprall verschlechtern.');
   elsif bus_seat = '04' then
     if p_category = 'red' then
       c_finding := 'Blässe und Kreislaufauffälligkeiten nach dem Bauchanprall. ' || c_finding;
     end if;
     focus := focus || array['C'];
     risks := array_append(risks, 'C · Nach stumpfem Bauchtrauma ist eine verzögerte Kreislaufverschlechterung durch innere Blutung möglich.');
   end if;
 elsif station and p_category not in ('affected', 'black') then
   e_finding := case
     when profile = 'green-yellow' and p_category = 'yellow' then 'Zunehmende Schmerzen und eingeschränkte Beweglichkeit.'
     when profile = 'urgent' then 'Starke Schmerzen und Schonhaltung im betroffenen Bereich.'
     when profile in ('urgent-red', 'red-ex', 'critical') then 'Schmerzen oder Anprall nach dem Unfallmechanismus.'
     when p_category = 'green' then 'Leichte Schmerzen im betroffenen Bereich.'
     else 'Beschwerden nach dem Unfall; siehe Patientenstory.' end;
   if p_model->>'car_entrapment' not in ('none', 'enclosed') then
     e_finding := e_finding || ' Die Einklemmung begrenzt die Untersuchung.';
   elsif p_model->>'car_entrapment' = 'enclosed' then
     e_finding := e_finding || ' Die Person ist eingeschlossen.';
   end if;
   focus := focus || array['E'];
   if profile in ('urgent-red', 'red-ex', 'critical') then
     if p_category = 'red' then
       c_finding := 'Blässe und Hinweise auf Kreislaufverschlechterung. ' || c_finding;
       d_finding := case when gcs <= 8 then 'Keine verständliche Auskunft. '
         when gcs <= 12 then 'Nur kurze, unklare Reaktionen. '
         when gcs < 15 then 'Verzögerte Reaktion auf Ansprache. '
         else 'Wach und orientiert. ' end || d_finding;
       focus := focus || array['C', 'D'];
     end if;
     risks := array_append(risks, 'C/D · Zunehmende Kreislaufstörung und Bewusstseinseintrübung im Verlauf möglich.');
   elsif profile = 'green-yellow' and p_category = 'green' then
     risks := array_append(risks, 'E · Schmerzen können zunehmen und die Beweglichkeit einschränken.');
   end if;
 end if;

 return jsonb_build_object(
   'findings', jsonb_build_object('X', x_finding, 'A', a_finding, 'B', b_finding, 'C', c_finding, 'D', d_finding,
     'E', coalesce(e_finding, 'Weitere Verletzungen und Temperatur sind im Fallprofil nicht gesondert beschrieben.')),
   'focus', focus, 'risks', risks,
   'note', case when station then nullif(btrim(p_model->>'car_injury'), '') end
 );
end;
$$;

-- Call while holding the session row lock used by both trainer commands and student writes.
create or replace function traumasim_private.reset_patient_runs(
 p_session uuid, p_patient text, p_now timestamptz, p_cutoff timestamptz default null
) returns void language sql set search_path = '' as $$
 with cleared as (
   update public.traumasim_patients p
   set started_at = null, paused_at = null, accumulated_pause_seconds = 0,
       state = '{}'::jsonb, updated_at = p_now, revision = p.revision + 1,
       first_triage_at = null, first_triage_source = null, first_care_at = null,
       first_support_at = null, first_finding_at = null, first_conversation_at = null
   where p.session_id = p_session and (p_patient is null or p.patient_key = p_patient)
     and (p_cutoff is null or p.started_at is null or p.started_at < p_cutoff)
   returning p.id
 )
 delete from traumasim_private.triage_decisions d using cleared c where d.patient_id = c.id;
$$;

-- The sheet belongs to the exercise owner. It is never included in student
-- snapshots, shared reports, templates, or the frequently polled trainer status.
create or replace function traumasim_private.empty_observation_sheet()
returns jsonb language sql immutable set search_path = '' as $$
 with section as (
   select jsonb_build_object('name','','medical_count',0,'technical_count',0,'measures',jsonb_build_object(
     'medical',false,'rolling',false,'sliding',false,'fire',false,'stabilization',false,
     'binding',false,'support',false,'traffic',false,'technical',false,'pneumatic',false,'hydraulic',false)) as initial
 )
 select jsonb_build_object(
   'section_count',1,'include_gwr2',false,
   'sections',jsonb_build_object('1',initial,'2',initial,'3',initial),
   'vehicles',jsonb_build_object('hlf1',null,'dlk',null,'hlf2',null,'gwr2',null),
   'orders','{}'::jsonb,'order_ids','[]'::jsonb)
 from section;
$$;

create table if not exists traumasim_private.exercise_observation_sheets (
 session_id uuid primary key references public.traumasim_sessions(id) on delete cascade,
 sheet jsonb not null
);
alter table traumasim_private.exercise_observation_sheets enable row level security;
revoke all on traumasim_private.exercise_observation_sheets from public, anon, authenticated;

-- A run belongs to its exercise. Only explicitly deleting the exercise removes its history.
alter table public.traumasim_sessions add column if not exists run_no integer not null default 1;
alter table public.traumasim_sessions
 drop constraint if exists traumasim_sessions_trainer_id_fkey,
 add constraint traumasim_sessions_trainer_id_fkey foreign key (trainer_id) references auth.users(id) on delete restrict;
alter table traumasim_private.exercise_templates
 drop constraint if exists exercise_templates_trainer_id_fkey,
 add constraint exercise_templates_trainer_id_fkey foreign key (trainer_id) references auth.users(id) on delete restrict;

create table if not exists traumasim_private.exercise_runs (
 session_id uuid references public.traumasim_sessions(id) on delete cascade,
 run_no integer not null, ended_at timestamptz not null, reason text not null,
 report jsonb not null, sheet jsonb not null, primary key(session_id,run_no)
);
create table if not exists traumasim_private.exercise_events (
 session_id uuid references public.traumasim_sessions(id) on delete cascade,
 run_no integer not null, seq bigint generated always as identity,
 entry jsonb not null, primary key(session_id,run_no,seq)
);
create table if not exists traumasim_private.exercise_team (
 session_id uuid references public.traumasim_sessions(id) on delete cascade,
 member_id uuid references auth.users(id) on delete cascade,
 email text not null, duty text not null check(duty in ('guest','patient','observer')),
 primary key(session_id,member_id), unique(session_id,email)
);
create index if not exists exercise_team_member on traumasim_private.exercise_team(member_id);
alter table traumasim_private.exercise_runs enable row level security;
alter table traumasim_private.exercise_events enable row level security;
alter table traumasim_private.exercise_team enable row level security;
revoke all on traumasim_private.exercise_runs, traumasim_private.exercise_events,
 traumasim_private.exercise_team from public, anon, authenticated;
alter table traumasim_private.exercise_observation_sheets add column if not exists undo jsonb;

create or replace function traumasim_private.team_duty(sid uuid, member uuid)
returns text language sql stable set search_path='' as $$
 select t.duty from traumasim_private.exercise_team t join auth.users u on u.id=t.member_id
 where t.session_id=sid and t.member_id=member and t.email=lower(u.email) and u.email_confirmed_at is not null;
$$;

create or replace function traumasim_private.finish_run(s public.traumasim_sessions, stamp timestamptz, reason text)
returns void language plpgsql set search_path='' as $$
begin
 -- Caller holds the session lock, which also serializes student and observer changes.
 insert into traumasim_private.exercise_runs(session_id,run_no,ended_at,reason,report,sheet)
 values(s.id,s.run_no,stamp,reason,
   traumasim_private.exercise_report(s,stamp) || jsonb_build_object('active',false,'ended_at',stamp),
   coalesce((select o.sheet from traumasim_private.exercise_observation_sheets o where o.session_id=s.id),
     traumasim_private.empty_observation_sheet()));
 delete from traumasim_private.exercise_observation_sheets o where o.session_id=s.id;
 delete from traumasim_private.exercise_team t where t.session_id=s.id;
 update public.traumasim_sessions set run_no=run_no+1,review_released_at=null where id=s.id;
end;
$$;

create or replace function traumasim_private.reset_due_exercise(p_session uuid, p_now timestamptz)
returns boolean language plpgsql set search_path = '' as $$
declare
 local_day date := (p_now at time zone 'Europe/Berlin')::date;
 midnight_at timestamptz := local_day::timestamp at time zone 'Europe/Berlin';
 exercise public.traumasim_sessions%rowtype;
begin
 select s.* into exercise from public.traumasim_sessions s
 where s.id=p_session and s.last_reset_day < local_day and s.created_at < midnight_at
   and s.trainer_id is not null and s.inactive_at is null and s.expires_at > p_now for update;
 if not found then return false; end if;
 perform traumasim_private.finish_run(exercise,midnight_at,'midnight');
 update public.traumasim_sessions s set last_reset_day=local_day,
   arrived_at=case when s.arrived_at >= midnight_at then s.arrived_at end where s.id=p_session;
 perform traumasim_private.reset_patient_runs(p_session, null, p_now, midnight_at);
 return true;
end;
$$;


create or replace function traumasim_private.reset_due_exercises()
returns integer language plpgsql set search_path = '' as $$
declare
 run_at timestamptz := clock_timestamp();
 local_day date := (run_at at time zone 'Europe/Berlin')::date;
 exercise_id uuid;
 reset_count integer := 0;
begin
 for exercise_id in
   select s.id from public.traumasim_sessions s
   where s.last_reset_day < local_day and s.trainer_id is not null and s.inactive_at is null
     and s.expires_at > run_at and s.created_at < (local_day::timestamp at time zone 'Europe/Berlin')
   order by s.id for update skip locked
 loop
   if traumasim_private.reset_due_exercise(exercise_id, clock_timestamp()) then reset_count := reset_count + 1; end if;
 end loop;
 return reset_count;
end;
$$;

-- Adapt only the reviewed stock profiles. Fingerprints exclude the label added during booking.
-- A copy with any altered clinical content keeps its original model and authored text.
create or replace function traumasim_private.builtin_clinical_view(p_patient text, p_model jsonb)
returns jsonb language plpgsql immutable strict set search_path = '' as $$
declare
 fingerprint text;
 stages jsonb;
 revised_points jsonb;
 hemorrhage boolean := false;
begin
 if p_patient <> 'fahrer' and (p_patient !~ '^bus-(5|10)-[0-9]{2}$' or not (p_model ? 'bus_briefing')) then
   return p_model;
 end if;
 fingerprint := md5((p_model - 'name' - 'bus_briefing')::text);
 case fingerprint
   when '5e6de05cf39dbdcc8e0bd973f6ea2d23' then
     hemorrhage := true;
     stages := $voice$[
  {
    "at_seconds": 360,
    "condition": "Blass und unruhig, noch orientiert. Durst und Schwindel nehmen zu.",
    "story": "Mein Bein tut sehr weh. Mir wird schwindelig.",
    "questions": "Ich habe Durst."
  },
  {
    "at_seconds": 751,
    "condition": "Blass und kaltschweißig. Die Antworten sind verzögert, die Orientierung lässt nach.",
    "story": "Mein Bein … mir ist schwindelig.",
    "questions": "Die Person kann den Hergang nicht mehr zusammenhängend schildern."
  },
  {
    "at_seconds": 1126,
    "condition": "Die Person öffnet die Augen auf Ansprache und antwortet nur mit einzelnen Worten.",
    "story": "Bein … Schmerzen …",
    "questions": null
  },
  {
    "at_seconds": 1351,
    "condition": "Deutlich bewusstseinsgetrübt. Auf Ansprache kommen nur noch Laute; eine Befragung gelingt nicht.",
    "story": "Die Person stöhnt, ohne verständliche Worte zu bilden.",
    "questions": null
  }
]$voice$::jsonb;
   when '9abaef2c8bb1d6acc6e3d013e4594afd' then
     stages := $voice$[
  {
    "at_seconds": 751,
    "condition": "Schläfrig, öffnet die Augen auf Ansprache, äußert einzelne Wörter und folgt einer einfachen Aufforderung.",
    "story": "Kopf … weh …",
    "questions": null
  }
]$voice$::jsonb;
   when '09128864e0b9e698cc264c2680e9c19a' then
     hemorrhage := true;
     stages := $voice$[
  {
    "at_seconds": 300,
    "condition": "Die Bauchschmerzen nehmen zu. Die Person sitzt nach vorn gebeugt und wird blass.",
    "story": "Jetzt tut mir der Bauch richtig weh. Vorhin war mir nur flau.",
    "questions": "Der Bauch ist gegen die Sitzlehne geprallt."
  },
  {
    "at_seconds": 600,
    "condition": "Starke Bauchschmerzen, kaltschweißige Haut und Schwindel.",
    "story": "Mein Bauch! Mir wird schwarz vor Augen.",
    "questions": null
  },
  {
    "at_seconds": 751,
    "condition": "Zunehmend benommen und kaltschweißig. Die Person antwortet verzögert.",
    "story": "Mein Bauch … mir ist kalt.",
    "questions": null
  },
  {
    "at_seconds": 1351,
    "condition": "Die Person wird schläfrig, reagiert auf Ansprache und äußert nur noch einzelne Wörter.",
    "story": "Bauch … kalt …",
    "questions": null
  }
]$voice$::jsonb;
   else return p_model;
 end case;
 if hemorrhage then
   -- Isolated bleeding may compromise oxygen delivery despite nearly normal arterial saturation.
   select jsonb_agg(point || jsonb_build_object('o', greatest((point->>'o')::integer,97)) order by seq)
   into revised_points from jsonb_array_elements(p_model->'points') with ordinality as sample(point,seq);
   p_model := jsonb_set(p_model, '{points}', revised_points);
 end if;
 return p_model || jsonb_build_object('builtin_voice_stages', stages);
end;
$$;
revoke all on function traumasim_private.builtin_clinical_view(text,jsonb) from public, anon, authenticated;

create or replace function traumasim_private.student_snapshot_core(
 p_case text, p_patient text, p_code text, p_start_revision integer, p_selection text, p_seen_revision integer, capture_target boolean
) returns jsonb language plpgsql set search_path = '' as $$
declare
 exercise public.traumasim_sessions%rowtype;
 patient public.traumasim_patients%rowtype;
 model jsonb;
 base_model jsonb;
 manual_category text;
 snapshot_time timestamptz;
 seconds numeric;
 run_seconds numeric;
 care_start numeric;
 care_seconds numeric;
 first_bp_time integer;
 pause_entry record;
 survey jsonb;
 duration integer;
 progression jsonb;
 vitals jsonb;
 bp_interval integer;
 bp_time integer;
 previous_bp_time integer;
 cuff_time integer;
 cuff_category text;
 cuff_sample jsonb;
 bp_values jsonb;
 previous_bp_values jsonb;
 bp_wall_time timestamptz;
 previous_bp_wall_time timestamptz;
 next_bp_wall_time timestamptz;
 next_bp_time integer;
 tracked_pause_seconds numeric;
 bp_pause_seconds numeric;
 previous_bp_pause_seconds numeric;
 affected boolean;
 static_black boolean;
 category text;
 triage_delay integer;
 condition_index integer;
 observation text;
 generated_story jsonb;
 current_voice jsonb;
 can_select boolean;
 decision traumasim_private.triage_decisions%rowtype;
 exercise_access boolean := split_part(p_code, '.', 2) like 'j%';
 preview_access boolean := split_part(p_code, '.', 2) like 'p%';
begin
 if p_code is null or p_code !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[jp]?[0-9a-f]{64}$' then
   raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
 end if;

 select s.* into exercise
 from public.traumasim_sessions s
 where s.id = split_part(p_code, '.', 1)::uuid and s.case_key = p_case
   and s.trainer_id is not null
   and s.inactive_at is null and s.expires_at > clock_timestamp();
 if not found or p_patient is null
   or sha256(convert_to(case
        when exercise_access then traumasim_private.exercise_code(exercise.id, exercise.case_key, exercise.signing_key)
        when preview_access then traumasim_private.preview_code(exercise.id, p_patient, exercise.signing_key)
        else traumasim_private.patient_code(exercise.id, p_patient, exercise.signing_key) end, 'UTF8'))
        <> sha256(convert_to(p_code, 'UTF8')) then
   raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
 end if;
 if exercise_access and p_patient like any (array['car-%', 'truck-%', 'object-%']) then
   raise exception using errcode = 'P0002', message = 'Für diesen Patienten ist der einzelne Stations-QR erforderlich.';
 end if;

 -- A first scan can arrive before cron has acquired this exercise's lock.
 if not preview_access and exercise.last_reset_day < (clock_timestamp() at time zone 'Europe/Berlin')::date then
   perform traumasim_private.reset_due_exercise(exercise.id, clock_timestamp());
 end if;

 if p_start_revision is not null and not preview_access then
   -- Serialize starts with whole-exercise resets and instructor commands.
   select s.* into exercise from public.traumasim_sessions s
   where s.id = exercise.id and s.inactive_at is null and s.expires_at > clock_timestamp() for update;
   if not found or exercise.expires_at <= clock_timestamp() then
     raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
   end if;
   update public.traumasim_patients
   set started_at = clock_timestamp(), updated_at = clock_timestamp()
   where session_id = exercise.id and patient_key = p_patient
     and revision = p_start_revision and started_at is null and exercise.review_released_at is null;
 end if;

 select p.* into patient from public.traumasim_patients p
 where p.session_id = exercise.id and p.patient_key = p_patient;
 if not found then
   if exercise_access then
     raise exception using errcode = 'P0002', message = 'Diese Station gehört nicht zu deiner Übung.';
   end if;
   raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
 end if;
 -- Exam care belongs to the confirmed choice on this station. Shared first
 -- timestamps remain available to instructors, but cannot open another monitor.
 if exercise.triage_mode='exam' then
   if p_seen_revision=patient.revision and p_selection ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
     select d.* into decision from traumasim_private.triage_decisions d
       where d.patient_id=patient.id and d.event_id=p_selection::uuid;
   end if;
   patient.first_conversation_at:=null;
   patient.first_care_at:=case when decision.selection in ('green','yellow','red') then decision.action_at end;
   patient.first_support_at:=case when decision.selection='affected' then decision.action_at end;
   patient.first_finding_at:=case when decision.selection in ('black','unaffected') then decision.action_at end;
 end if;
 model := patient.scenario_model;
 if model is null then
   select m.model into model from traumasim_private.models m
   where m.case_key = p_case and m.patient_key = p_patient;
 end if;
 if model is null then
   raise exception using errcode = '42501', message = 'Patientenzugang ungültig oder abgelaufen';
 end if;

 base_model := traumasim_private.builtin_clinical_view(p_patient,model);
 manual_category := traumasim_private.manual_category_at(patient.state,null);
 model := traumasim_private.live_model(base_model,manual_category);
 snapshot_time := clock_timestamp();
 duration := traumasim_private.patient_duration(model);
 progression := model->'progression';
 run_seconds := traumasim_private.elapsed(patient.started_at, patient.paused_at, patient.accumulated_pause_seconds, snapshot_time);
 seconds := least(duration, run_seconds);
 if patient.first_care_at is not null and patient.started_at is not null then
   -- Locate the confirmation on the simulation clock, including confirmations during a pause.
   care_start := extract(epoch from (patient.first_care_at - patient.started_at));
   for pause_entry in
     select p.at, p.duration from jsonb_to_recordset(coalesce(patient.state->'monitor_pauses', '[]'::jsonb))
       as p(at numeric, duration numeric) order by p.at
   loop
     exit when care_start <= pause_entry.at;
     care_start := greatest(pause_entry.at, care_start - pause_entry.duration);
   end loop;
   if patient.paused_at < patient.first_care_at then
     care_start := care_start - extract(epoch from (patient.first_care_at - patient.paused_at));
   end if;
   care_start := greatest(0, care_start);
   care_seconds := greatest(0, run_seconds - care_start);
   first_bp_time := ceil(care_start + 70)::integer;
 end if;
 vitals := traumasim_private.live_vitals(base_model, manual_category, seconds);
 bp_interval := case when model->'nibpFastCycle' = 'true'::jsonb then 180 else 300 end;
 next_bp_time := first_bp_time;
 if run_seconds >= first_bp_time then
   -- Keep the schedule tied to care. A monitor-free interval produces no cuff reading.
   cuff_time := first_bp_time + floor((least(run_seconds,greatest(duration,first_bp_time)) - first_bp_time) / bp_interval)::integer * bp_interval;
   next_bp_time := cuff_time + bp_interval;
   while cuff_time >= first_bp_time loop
     cuff_category := traumasim_private.manual_category_at(patient.state,cuff_time);
     cuff_sample := traumasim_private.live_vitals(base_model,cuff_category,least(duration,cuff_time));
     if coalesce(cuff_category,traumasim_private.patient_category(base_model,p_patient,patient.scenario_model is not null,
          least(duration,cuff_time),cuff_sample)) not in ('unaffected','affected','black') then
       if bp_time is null then
         bp_time := cuff_time;
         bp_values := cuff_sample;
       else
         previous_bp_time := cuff_time;
         previous_bp_values := cuff_sample;
         exit;
       end if;
     end if;
     cuff_time := cuff_time - bp_interval;
   end loop;
   -- Only pauses before a completed measurement shift its wall-clock timestamp.
   select coalesce(sum(p.duration), 0),
          coalesce(sum(p.duration) filter (where p.at < bp_time), 0),
          coalesce(sum(p.duration) filter (where p.at < previous_bp_time), 0)
   into tracked_pause_seconds, bp_pause_seconds, previous_bp_pause_seconds
   from jsonb_to_recordset(coalesce(patient.state->'monitor_pauses', '[]'::jsonb)) as p(at numeric, duration numeric);
   -- Older exercises may contain pauses without a recorded position.
   if tracked_pause_seconds = patient.accumulated_pause_seconds then
     bp_wall_time := patient.started_at + make_interval(secs => (bp_time + bp_pause_seconds)::double precision);
     if previous_bp_values is not null then
       previous_bp_wall_time := patient.started_at + make_interval(
         secs => (previous_bp_time + previous_bp_pause_seconds)::double precision);
     end if;
   end if;
 end if;
 if patient.paused_at is null and next_bp_time <= greatest(duration, first_bp_time)
    and (progression->>'to' is distinct from 'black' or next_bp_time < duration) then
   next_bp_wall_time := patient.started_at + make_interval(
     secs => (next_bp_time + patient.accumulated_pause_seconds)::double precision);
   if next_bp_wall_time >= exercise.expires_at then
     next_bp_wall_time := null;
   end if;
 end if;
 category := coalesce(manual_category,traumasim_private.patient_category(model, p_patient, patient.scenario_model is not null, seconds, vitals));
 affected := category = 'affected';
 static_black := model->'black' = 'true'::jsonb;
 -- Training timings follow the category available at the current patient time.
 triage_delay := case category when 'unaffected' then 10 when 'affected' then 10 when 'green' then 10 when 'yellow' then 20 else 35 end;
 condition_index := case
   when p_patient = 'beifahrer' then least(3, floor(seconds / 420)::integer)
   when (vitals->>'g')::integer <= 12 then 3
   when (vitals->>'s')::integer < 100 then 2
   when (vitals->>'h')::integer >= 110 then 1
   else 0 end;
 observation := case
   when category='unaffected' then 'Ruhig und ansprechbar. Die Person gibt keine Beschwerden an.'
   when static_black then 'Die Person reagiert nicht.'
   when category = 'black' then 'Die Person reagiert im Übungsmodell nicht mehr.'
   when progression->>'from' = 'green' then case category
     when 'green' then 'Wach und orientiert. Schmerzen am Unterschenkel, kann noch selbst gehen.'
     else 'Der Unterschenkel schwillt an. Die Schmerzen nehmen zu, Auftreten ist nicht mehr möglich.' end
   when progression->>'to' = 'red' and category = 'red' then 'Die Person wird blass und benommen. Der Kreislauf verschlechtert sich.'
   else model->'condition'->>condition_index end;
 generated_story := traumasim_private.station_story(model, p_patient, category, (vitals->>'g')::integer);
 observation := coalesce(generated_story->>'condition', observation);
 if manual_category is not null then
   current_voice := traumasim_private.manual_voice(model,p_patient);
   observation := current_voice->>'condition';
 elsif model ? 'builtin_voice_stages' then
   select stage - 'at_seconds' into current_voice
   from jsonb_array_elements(model->'builtin_voice_stages') stage
   where (stage->>'at_seconds')::integer <= seconds
   order by (stage->>'at_seconds')::integer desc limit 1;
   observation := coalesce(current_voice->>'condition', observation);
 end if;
 -- A team can record its own category from first contact.
 can_select := exercise.triage_mode in ('choose','exam') and patient.started_at is not null
   and exercise.review_released_at is null;
 if care_seconds is not null and category <> 'unaffected' then
   survey := traumasim_private.primary_survey(model, p_patient, category, vitals, bp_values)
     || jsonb_build_object('risks','[]'::jsonb,'note',null,'focus','[]'::jsonb);
   -- The survey must not disclose numerical findings ahead of the monitor.
   if category not in ('black','affected') then
     if care_seconds < 40 then
       survey := jsonb_set(survey, '{findings,B}', '"Befund wird erhoben …"');
     end if;
     if care_seconds < 25 then
       survey := jsonb_set(survey, '{findings,C}', '"Befund wird erhoben …"');
     end if;
     if care_seconds < 45 then
       survey := jsonb_set(survey, '{findings,D}', '"Befund wird erhoben …"');
     end if;
   end if;
 end if;
 return jsonb_build_object(
   'exercise_id', exercise.id, 'run_no', exercise.run_no,
   'identity', patient.identity_profile,
   'revision', patient.revision,
   'first_triage_at', patient.first_triage_at,
   'first_care_at', patient.first_care_at,
   'first_support_at', patient.first_support_at,
   'first_conversation_at', patient.first_conversation_at,
   'first_finding_at', patient.first_finding_at,
   'status', case when patient.started_at is null then 'ready'
     when seconds >= duration then 'finished' when patient.paused_at is not null then 'paused' else 'running' end,
   'elapsed', floor(seconds),
   'server_time', snapshot_time,
   'triage_mode', exercise.triage_mode,
   'triage_selectable', can_select,
   'review_released', exercise.review_released_at is not null,
   'observation', case when can_select then observation end,
   'current_voice', current_voice,
   'primary_survey', survey,
   'triage', case
     when exercise.triage_mode='exam' and exercise.review_released_at is not null and decision.event_id is not null then
       jsonb_build_object('category',decision.target,'red',decision.target='red','condition',null,
         'reason','Soll-Sichtung zum Zeitpunkt deiner Entscheidung.')
     when (exercise.triage_mode = 'automatic' and patient.started_at is not null
     and (seconds >= triage_delay or ((patient.state ? 'category_changes') and patient.first_triage_at is not null)))
     or (can_select and exercise.triage_mode='choose' and p_seen_revision = patient.revision and p_selection in ('red', 'yellow', 'green', 'unaffected','affected', 'black'))
     or (capture_target and can_select and exercise.triage_mode='exam' and p_seen_revision=patient.revision)
     then jsonb_build_object(
     'category', category, 'red', category = 'red',
     'condition', observation,
     'reason', coalesce(generated_story->>'reason', case when manual_category is not null then current_voice->>'condition' end, case when category = 'black' then 'Im Übungsmodell verstorben'
       when category = 'unaffected' then 'Anwesend, ohne eigenen Unterstützungsbedarf.'
       when affected then 'Unverletzt, aufgewühlt und betreuungsbedürftig'
       when category = 'red' then coalesce(nullif(model->>'triageReason', ''),
       'Soll-SK nach vereinfachter Übungsregel für Puls, systolischen Blutdruck oder Bewusstseinslage.')
       when category = 'green' then 'Gehfähig; Nachsichtung vorgesehen'
       when patient.scenario_model is not null then 'Schwer verletzt, ohne erkennbare vitale Bedrohung (Übungsmodell)'
       when p_patient = 'beifahrer' then 'Schwer verletzt, zunächst ohne erkennbare vitale Bedrohung'
       else 'Schwere Verletzung, Kreislauf zunächst kompensiert' end)
   ) end,
   'monitor', case when not affected and category not in ('black','unaffected') and care_seconds is not null then jsonb_strip_nulls(jsonb_build_object(
     'h', case when care_seconds >= 25 then vitals->'h' end,
     'o', case when care_seconds >= 25 then vitals->'o' end,
     'r', case when care_seconds >= 40 then vitals->'r' end,
     'g', case when care_seconds >= 45 then vitals->'g' end,
     's', bp_values->'s',
     'd', bp_values->'d',
     'bp_at', bp_time,
     'bp_wall_at', bp_wall_time,
     'bp_next_wall_at', next_bp_wall_time,
     'bp_previous', case when previous_bp_values is not null then jsonb_build_object(
       's', previous_bp_values->'s', 'd', previous_bp_values->'d', 'at', previous_bp_time,
       'wall_at', previous_bp_wall_time
     ) end,
     'ecg', case when care_seconds >= 90 then true end
   )) end,
   -- Preserve the complete snapshot for previously loaded student pages.
   'vitals', case when not affected and category not in ('black','unaffected') and care_seconds >= 120 then vitals || jsonb_build_object('s', bp_values->'s', 'd', bp_values->'d') end
 ) || case when patient.scenario_model is not null then jsonb_build_object('brief', jsonb_build_object(
   'title', exercise.title,
   'name', coalesce(case when p_patient ~ '^bus-(5|10)-[0-9]{2}$' and model ? 'bus_briefing' then
     'Bus · ' || split_part(p_patient, '-', 3) || case when split_part(p_patient, '-', 3) = '01' then ' Fahrer' else ' Fahrgast' end
     when p_patient like 'car-%' then
     'Pkw ' || (model->>'car_number') || ' – ' || coalesce(case model->>'car_seat'
       when 'driver' then 'Fahrer' when 'front' then 'Beifahrer'
       when 'rear-left' then 'hinten links' when 'rear-center' then 'hinten Mitte'
       when 'rear-right' then 'hinten rechts' end,
       (regexp_match(model->>'name', ' · (Fahrer|Beifahrer|hinten links|hinten Mitte|hinten rechts)(platz)?$'))[1])
     end, model->>'name'),
   'intro', case when manual_category is not null then ''
     when model->>'station_kind' = 'truck' and model->>'car_entrapment' = 'door'
     then regexp_replace(model->>'intro', 'Tür und B-Säule eingeklemmt[.]$', 'Tür und Kabinenrahmen eingeklemmt.')
     when generated_story is not null and (model->>'car_seat' like 'rear-%'
       or model->>'name' ~ ' · hinten (links|Mitte|rechts)$')
     then regexp_replace(model->>'intro', 'zwischen Sitz und Armaturenbrett eingeklemmt[.]$',
       'im Bereich der hinteren Sitzreihe am verformten Vordersitz eingeklemmt.')
     else model->>'intro' end,
   'story', case
     when manual_category is not null then current_voice->>'story'
     when generated_story is not null then concat_ws(E'\n\n', generated_story->>'story',
       'Ergänzende Fallinformation: ' || (generated_story->>'additional'))
     when current_voice is not null then current_voice->>'story'
     when static_black then coalesce(nullif(model->>'story', ''), observation)
     when category = 'black' then 'Die Person gibt im Übungsmodell keine Antwort mehr.'
     else model->>'story' end,
   'questions', case when current_voice is not null then current_voice->>'questions' when category <> 'black' then model->>'questions' end
 )) else '{}'::jsonb end;
end;
$$;
revoke all on function traumasim_private.student_snapshot_core(text,text,text,integer,text,integer,boolean) from public, anon, authenticated;

create or replace function traumasim_private.student_snapshot(
 p_case text, p_patient text, p_code text, p_start_revision integer, p_selection text, p_seen_revision integer
) returns jsonb language sql set search_path = '' as $$
 select traumasim_private.student_snapshot_core(p_case,p_patient,p_code,p_start_revision,p_selection,p_seen_revision,false);
$$;

create or replace function traumasim_private.student(
 p_case text, p_patient text, p_code text, p_start_revision integer default null
) returns jsonb language sql security definer set search_path = '' as $$
 select traumasim_private.student_snapshot(p_case, p_patient, p_code, p_start_revision, null, null);
$$;

create or replace function traumasim_private.student_assess(
 p_case text, p_patient text, p_code text, p_selection text, p_seen_revision integer
) returns jsonb language sql security definer set search_path = '' as $$
 select traumasim_private.student_snapshot(p_case, p_patient, p_code, null, p_selection, p_seen_revision);
$$;

create or replace function traumasim_private.student_mark_triage(
 p_case text, p_patient text, p_code text, p_seen_revision integer, p_source text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 marked_at timestamptz := clock_timestamp();
 snapshot jsonb;
 exercise public.traumasim_sessions%rowtype;
begin
 snapshot := traumasim_private.student_snapshot(p_case, p_patient, p_code, null, null, null);
 if p_source is not null and p_source not in ('student_choice', 'automatic') then
   raise exception using errcode = '22023', message = 'Die Herkunft der Sichtung ist ungültig.';
 end if;
 if split_part(p_code, '.', 2) like 'p%'
    or (snapshot->'triage_selectable' is distinct from 'true'::jsonb and snapshot->>'triage' is null)
    or (snapshot->>'revision')::integer is distinct from p_seen_revision then
   return jsonb_build_object('recorded', false);
 end if;

 -- Recheck the timing reference, mode and patient revision while serialized with trainer actions.
 select s.* into exercise from public.traumasim_sessions s
 where s.id = (snapshot->>'exercise_id')::uuid and s.inactive_at is null and s.expires_at > clock_timestamp() for update;
 if not found or exercise.triage_mode='exam' or exercise.triage_mode is distinct from snapshot->>'triage_mode' or exercise.expires_at <= clock_timestamp()
    or (p_source = 'student_choice' and exercise.triage_mode <> 'choose')
    or (p_source = 'automatic' and exercise.triage_mode <> 'automatic') then
   return jsonb_build_object('recorded', false);
 end if;
 update public.traumasim_patients p
 set first_triage_at = least(p.first_triage_at, marked_at),
     first_triage_source = case when p.first_triage_at is null or marked_at < p.first_triage_at
       then p_source
       else p.first_triage_source end
 where p.session_id = exercise.id and p.patient_key = p_patient and p.revision = p_seen_revision;
 return jsonb_build_object('recorded', found);
end;
$$;

-- Older student pages can still mark a time without asserting its origin.
create or replace function traumasim_private.student_mark_triage(
 p_case text, p_patient text, p_code text, p_seen_revision integer
) returns jsonb language sql security definer set search_path = '' as $$
 select traumasim_private.student_mark_triage(p_case, p_patient, p_code, p_seen_revision, null);
$$;

-- Verify the signed access before acquiring the session lock, then read the current
-- revision and model under the same lock used by resets, mode changes and edits.
create or replace function traumasim_private.action_snapshot(
 p_case text, p_patient text, p_code text, p_seen_revision integer, p_selection text
) returns jsonb language plpgsql set search_path = '' as $$
declare
 snapshot jsonb;
begin
 snapshot := traumasim_private.student_snapshot(p_case, p_patient, p_code, null, null, null);
 if split_part(p_code, '.', 2) like 'p%' or (snapshot->>'revision')::integer is distinct from p_seen_revision then
   return null;
 end if;
 perform 1 from public.traumasim_sessions s where s.id = (snapshot->>'exercise_id')::uuid for update;
 snapshot := traumasim_private.student_snapshot_core(p_case, p_patient, p_code, null, p_selection, p_seen_revision, true);
 if (snapshot->>'revision')::integer is distinct from p_seen_revision or snapshot->>'status' = 'ready' then
   return null;
 end if;
 return snapshot;
end;
$$;

create or replace function traumasim_private.student_record_choice(
 p_case text, p_patient text, p_code text, p_seen_revision integer, p_selection text, p_event_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 snapshot jsonb;
 patient_id_value uuid;
 recorded_time timestamptz;
begin
 if p_event_id is null or p_selection is null or p_selection not in ('green','yellow','red','affected','black','unaffected') then
   raise exception using errcode = '22023', message = 'Ungültige Sichtungsentscheidung.';
 end if;
 snapshot := traumasim_private.action_snapshot(p_case, p_patient, p_code, p_seen_revision, p_selection);
 if snapshot is null or snapshot->>'triage_selectable' is distinct from 'true'
    or snapshot#>>'{triage,category}' is null then
   return jsonb_build_object('recorded', false);
 end if;
 select p.id into strict patient_id_value from public.traumasim_patients p
 where p.session_id = (snapshot->>'exercise_id')::uuid and p.patient_key = p_patient;
 recorded_time := (snapshot->>'server_time')::timestamptz;
 insert into traumasim_private.triage_decisions (patient_id,event_id,recorded_at,elapsed,selection,target)
 values (patient_id_value,p_event_id,recorded_time,(snapshot->>'elapsed')::integer,p_selection,snapshot#>>'{triage,category}')
 on conflict (patient_id,event_id) do nothing;
 if found then
   update public.traumasim_patients set first_triage_at = recorded_time, first_triage_source = 'student_choice'
   where id = patient_id_value and (first_triage_at is null or first_triage_at > recorded_time);
 else
   return jsonb_build_object('recorded', exists (
     select 1 from traumasim_private.triage_decisions d
     where d.patient_id = patient_id_value and d.event_id = p_event_id and d.selection = p_selection));
 end if;
 -- No target is returned on write.
 return jsonb_build_object('recorded', true);
end;
$$;

create or replace function traumasim_private.student_mark_care(
 p_case text, p_patient text, p_code text, p_seen_revision integer, p_action text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 snapshot jsonb;
 expected_action text;
 exam_choice traumasim_private.triage_decisions%rowtype;
 exam_stamp timestamptz;
 result jsonb;
begin
 -- The internal selection only resolves the model category. No comparison leaves this RPC.
 snapshot := traumasim_private.action_snapshot(p_case, p_patient, p_code, p_seen_revision, 'green');
 if snapshot is null or snapshot#>>'{triage,category}' is null
    or (snapshot->>'triage_mode' = 'choose' and snapshot->>'first_triage_at' is null) then
   return jsonb_build_object('recorded', false);
 end if;
 if snapshot->>'triage_mode'='exam' then
   -- The submitted action must belong to this exact decision. The result is
   -- independent of the model category, including when a choice was incorrect.
   if snapshot->>'review_released'='true' or p_action is null or
      p_action !~ '^(medical|support|finding):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
     return jsonb_build_object('recorded',false);
   end if;
   select d.* into exam_choice from traumasim_private.triage_decisions d
   join public.traumasim_patients p on p.id=d.patient_id
   where p.session_id=(snapshot->>'exercise_id')::uuid and p.patient_key=p_patient
     and d.event_id=split_part(p_action,':',2)::uuid;
   if not found then return jsonb_build_object('recorded',false);end if;
   p_action:=split_part(p_action,':',1);
   expected_action:=case exam_choice.selection when 'affected' then 'support'
     when 'black' then 'finding' when 'unaffected' then 'finding' else 'medical' end;
   if p_action is distinct from expected_action then return jsonb_build_object('recorded',false);end if;
   update traumasim_private.triage_decisions d set action_at=coalesce(d.action_at,(snapshot->>'server_time')::timestamptz)
    where d.patient_id=exam_choice.patient_id and d.event_id=exam_choice.event_id returning action_at into exam_stamp;
 else
   expected_action := case snapshot#>>'{triage,category}'
    when 'unaffected' then 'conversation' when 'affected' then 'support' when 'black' then 'finding' else 'medical' end;
 end if;
 if p_action is distinct from expected_action then
   return jsonb_build_object('recorded', false);
 end if;
 update public.traumasim_patients p
 set first_care_at = case when p_action = 'medical' then coalesce(p.first_care_at, (snapshot->>'server_time')::timestamptz) else p.first_care_at end,
     first_support_at = case when p_action = 'support' then coalesce(p.first_support_at, (snapshot->>'server_time')::timestamptz) else p.first_support_at end,
     first_conversation_at = case when p_action = 'conversation' then coalesce(p.first_conversation_at, (snapshot->>'server_time')::timestamptz) else p.first_conversation_at end,
     first_finding_at = case when p_action = 'finding' then coalesce(p.first_finding_at, (snapshot->>'server_time')::timestamptz) else p.first_finding_at end
 where p.session_id = (snapshot->>'exercise_id')::uuid and p.patient_key = p_patient
 returning jsonb_build_object('recorded', true, 'first_care_at', p.first_care_at,
   'first_conversation_at',p.first_conversation_at,'first_support_at', p.first_support_at, 'first_finding_at', p.first_finding_at) into result;
 if exam_stamp is not null then
   return jsonb_build_object('recorded',true,'first_care_at',case when p_action='medical' then exam_stamp end,
    'first_support_at',case when p_action='support' then exam_stamp end,
    'first_finding_at',case when p_action='finding' then exam_stamp end);
 end if;
 return result;
end;
$$;

-- Match only the device's own random receipt IDs, scoped to station and run.
create or replace function traumasim_private.student_review(
 p_case text,p_patient text,p_code text,p_run integer,p_receipts jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 snap jsonb;
 s public.traumasim_sessions%rowtype;
 result jsonb;
begin
 if jsonb_typeof(p_receipts) is distinct from 'array' or jsonb_array_length(p_receipts)>100 then
   raise exception using errcode='22023',message='Ungültige Auswahl.';
 end if;
 snap:=traumasim_private.student_snapshot(p_case,p_patient,p_code,null,null,null);
 select * into s from public.traumasim_sessions where id=(snap->>'exercise_id')::uuid for share;
 if not found or split_part(p_code,'.',2) like 'p%' or s.inactive_at is not null or s.expires_at<=clock_timestamp()
    or s.run_no is distinct from p_run or s.triage_mode='automatic'
    or (s.triage_mode='exam' and s.review_released_at is null) then
   return '[]'::jsonb;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object(
   'patient',p.patient_key, 'name',coalesce(p.scenario_model->>'name',initcap(p.patient_key)),
   'at',d.recorded_at,'selection',d.selection,'target',d.target,
   'action_at',case when s.triage_mode='exam' then d.action_at end
 ) order by d.recorded_at,d.event_id),'[]'::jsonb) into result
 from (select distinct r.patient,r.id from jsonb_to_recordset(p_receipts) r(patient text,id uuid)) req
 join public.traumasim_patients p on p.session_id=s.id and p.patient_key=req.patient
 join traumasim_private.triage_decisions d on d.patient_id=p.id and d.event_id=req.id
 where s.triage_mode='exam' or d.recorded_at<=clock_timestamp()-interval '4 seconds';
 return result;
end;
$$;
create or replace function public.traumasim_student_review(
 p_case text,p_patient text,p_code text,p_run integer,p_receipts jsonb
) returns jsonb language sql security invoker set search_path='' as $$
 select traumasim_private.student_review(p_case,p_patient,p_code,p_run,p_receipts);
$$;
revoke all on function traumasim_private.student_review(text,text,text,integer,jsonb),
 public.traumasim_student_review(text,text,text,integer,jsonb) from public,anon,authenticated;
grant execute on function traumasim_private.student_review(text,text,text,integer,jsonb),
 public.traumasim_student_review(text,text,text,integer,jsonb) to anon,authenticated;

-- Older clients explicitly confirm medical care and may only record that action.
create or replace function traumasim_private.student_mark_care(
 p_case text, p_patient text, p_code text, p_seen_revision integer
) returns jsonb language sql security definer set search_path = '' as $$
 select traumasim_private.student_mark_care(p_case, p_patient, p_code, p_seen_revision, 'medical');
$$;

create or replace function traumasim_private.decision_timeline(p_patient uuid)
returns jsonb language sql stable set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('at', d.recorded_at, 'elapsed', d.elapsed,
   'selection', d.selection, 'target', d.target,'action_at',d.action_at) order by d.recorded_at, d.event_id), '[]'::jsonb)
 from traumasim_private.triage_decisions d where d.patient_id = p_patient;
$$;

create table if not exists traumasim_private.trainer_access_requests (
 email text primary key,
 requested_at timestamptz not null default now(),
 invite_hash text unique,
 expires_at timestamptz,
 activation_id uuid,
 activation_until timestamptz,
 completed_at timestamptz,
 activated_user_id uuid references auth.users(id) on delete cascade
);
alter table traumasim_private.trainer_access_requests enable row level security;
revoke all on traumasim_private.trainer_access_requests from public, anon, authenticated;

create or replace function traumasim_private.require_trainer()
returns uuid language plpgsql stable set search_path = '' as $$
declare
 trainer uuid := auth.uid();
begin
 if not exists (
   select 1 from auth.users u
   join traumasim_private.trainers t on t.email = lower(u.email)
   left join traumasim_private.trainer_access_requests r on r.email = t.email and r.completed_at is not null
   where u.id = trainer and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()) and u.email_confirmed_at is not null
     and (r.email is null or (r.activated_user_id = u.id and exists (
       select 1 from auth.sessions s where s.user_id = u.id and s.id::text = auth.jwt()->>'session_id'
         and s.created_at >= r.completed_at
     )))
 ) then
   raise exception using errcode = '42501', message = 'Konto nicht für die Ausbilderansicht freigegeben';
 end if;
 return trainer;
end;
$$;

create or replace function traumasim_private.list_overview(p_trainer uuid, p_now timestamptz)
returns jsonb language sql stable set search_path = '' as $$
 with entries as (
   select s.id, s.title, s.case_key, s.expires_at, s.inactive_at,
     least(p_now, s.expires_at, s.inactive_at) as course_at,
     case when s.inactive_at is null and s.expires_at > p_now then 'active' else 'inactive' end as section,
     case when s.inactive_at is null and s.expires_at > p_now then s.created_at
       else coalesce(s.inactive_at, s.expires_at) end as sort_at,
     null::jsonb as saved_patients
   from public.traumasim_sessions s where s.trainer_id = p_trainer
   union all
   select t.id, t.title, t.case_key, null, null, p_now, 'templates', t.created_at, t.patients
   from traumasim_private.exercise_templates t where t.trainer_id = p_trainer
 ), roster as (
   select e.id, e.section, p.patient_key, p.scenario_model, p.started_at,
     p.paused_at, p.accumulated_pause_seconds, p.state
   from entries e join public.traumasim_patients p on p.session_id = e.id
   where e.section <> 'templates'
   union all
   select e.id, e.section, p.patient_key, p.scenario_model, null, null, 0, '{}'::jsonb
   from entries e
   cross join lateral jsonb_to_recordset(e.saved_patients) as p(patient_key text, scenario_model jsonb)
   where e.section = 'templates'
 ), summaries as (
   select e.id, e.section,
     jsonb_build_object(
       'car', count(distinct case when p.patient_key like 'car-%' then split_part(p.patient_key, '-', 2)
         when e.case_key = 'vu-baum' and p.patient_key in ('fahrer', 'beifahrer') then 'preset' end),
       'truck', count(distinct split_part(p.patient_key, '-', 2)) filter (where p.patient_key like 'truck-%'),
       'bus', count(distinct split_part(p.patient_key, '-', 2)) filter (where p.patient_key like 'bus-%'),
       'object', count(distinct split_part(p.patient_key, '-', 2)) filter (where p.patient_key like 'object-%'),
       'patients', count(p.patient_key)
     ) as counts,
     jsonb_build_object(
       'red', count(*) filter (where category.value = 'red'),
       'yellow', count(*) filter (where category.value = 'yellow'),
       'green', count(*) filter (where category.value = 'green'),
       'unaffected', count(*) filter (where category.value = 'unaffected'),
       'affected', count(*) filter (where category.value = 'affected'),
       'black', count(*) filter (where category.value = 'black')
     ) as categories
   from entries e
   left join roster p on p.id = e.id and p.section = e.section
   left join traumasim_private.models m on m.case_key = e.case_key and m.patient_key = p.patient_key
   cross join lateral (select coalesce(p.scenario_model, m.model) as model) patient_model
   cross join lateral (select least(traumasim_private.patient_duration(patient_model.model),
     traumasim_private.elapsed(p.started_at, least(p.paused_at, e.course_at), p.accumulated_pause_seconds, e.course_at)
   ) as seconds) t
   cross join lateral (select case when p.patient_key is not null then
     coalesce(traumasim_private.manual_category_at(p.state,null),
       traumasim_private.patient_category(patient_model.model, p.patient_key, p.scenario_model is not null,
         t.seconds, traumasim_private.vitals(patient_model.model, t.seconds))) end as value) category
   group by e.id, e.section
 ), overview as (
   select e.section, e.sort_at, e.id,
     jsonb_build_object('id', e.id, 'title', e.title, 'counts', s.counts, 'categories', s.categories)
     || case when e.section = 'templates' then '{}'::jsonb
       else jsonb_build_object('expires_at', e.expires_at, 'inactive_at', e.inactive_at) end as item
   from entries e join summaries s on s.id = e.id and s.section = e.section
 )
 select jsonb_build_object(
   'active', coalesce(jsonb_agg(item order by sort_at desc, id) filter (where section = 'active'), '[]'::jsonb),
   'inactive', coalesce(jsonb_agg(item order by sort_at desc, id) filter (where section = 'inactive'), '[]'::jsonb),
   'templates', coalesce(jsonb_agg(item order by sort_at desc, id) filter (where section = 'templates'), '[]'::jsonb)
 )
 from overview;
$$;

create or replace function traumasim_private.exercise_report(p_exercise public.traumasim_sessions, p_now timestamptz)
returns jsonb language sql stable set search_path = '' as $$
 with timing as (
   select p_exercise.inactive_at is null and p_exercise.expires_at > p_now as active,
     least(p_now, p_exercise.expires_at, p_exercise.inactive_at) as course_at
 )
 select jsonb_build_object(
   'id', p_exercise.id,
   'title', p_exercise.title,'triage_mode',p_exercise.triage_mode,'review_released_at',p_exercise.review_released_at,
   'active', timing.active,
   'created_at', p_exercise.created_at,
   'ended_at', case when not timing.active then coalesce(p_exercise.inactive_at, p_exercise.expires_at) end,
   'arrived_at', p_exercise.arrived_at,
   'patients', coalesce((
     select jsonb_agg(jsonb_build_object(
       'id', p.patient_key,'triage_mode',p_exercise.triage_mode,
       'identity', p.identity_profile,
       'name', coalesce(nullif(patient_model.model->>'name', ''), case
         when p_exercise.case_key = 'vu-baum' and p.patient_key = 'fahrer' then 'Fahrer'
         when p_exercise.case_key = 'vu-baum' and p.patient_key = 'beifahrer' then 'Beifahrer'
         else p.patient_key end),
       'status', case when p.started_at is null then 'ready'
         when t.seconds >= patient_model.duration then 'finished'
         when p.paused_at is not null or not timing.active then 'paused' else 'running' end,
       'category', coalesce(traumasim_private.manual_category_at(p.state,null),
         traumasim_private.patient_category(patient_model.model, p.patient_key, p.scenario_model is not null,
           t.seconds, traumasim_private.vitals(patient_model.model, t.seconds))),
       'elapsed', floor(t.seconds),
       'first_contact_at', p.started_at,
   'first_triage_at', p.first_triage_at,
   'first_triage_source', p.first_triage_source,
   'first_care_at', p.first_care_at,
   'first_support_at', p.first_support_at,
   'first_conversation_at', p.first_conversation_at,
   'first_conversation_seconds', floor(extract(epoch from (p.first_conversation_at - p_exercise.arrived_at))),
   'first_finding_at', p.first_finding_at,
   'first_support_seconds', floor(extract(epoch from (p.first_support_at - p_exercise.arrived_at))),
   'first_finding_seconds', floor(extract(epoch from (p.first_finding_at - p_exercise.arrived_at))),
   'triage_decisions', traumasim_private.decision_timeline(p.id),
   'first_contact_seconds', floor(extract(epoch from (p.started_at - p_exercise.arrived_at))),
   'first_care_seconds', floor(extract(epoch from (p.first_care_at - p_exercise.arrived_at))),
   'first_triage_seconds', floor(extract(epoch from (p.first_triage_at - p_exercise.arrived_at)))
     ) order by p.patient_key)
     from public.traumasim_patients p
     left join traumasim_private.models m on m.case_key = p_exercise.case_key and m.patient_key = p.patient_key
     cross join lateral (select coalesce(p.scenario_model, m.model) as model,
       traumasim_private.patient_duration(traumasim_private.live_model(coalesce(p.scenario_model, m.model),traumasim_private.manual_category_at(p.state,null))) as duration) patient_model
     cross join lateral (select least(patient_model.duration,
       traumasim_private.elapsed(p.started_at, least(p.paused_at, timing.course_at),
         p.accumulated_pause_seconds, timing.course_at)) as seconds) t
     where p.session_id = p_exercise.id
   ), '[]'::jsonb)
 )
 from timing;
$$;

create or replace function traumasim_private.trainer(
 p_action text default 'list', p_session uuid default null, p_patient text default null, p_title text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 trainer uuid := traumasim_private.require_trainer();
 exercise public.traumasim_sessions%rowtype;
 template traumasim_private.exercise_templates%rowtype;
 template_patients jsonb;
 new_session_id uuid;
 renamed_title text;
 snapshot_time timestamptz;
 archive_time timestamptz;
 exercise_active boolean;
 selected_email text;
 recipient_account uuid;
 share_token text;
 result jsonb;
begin

 if p_action = 'shared_report' then
   if p_title is null or p_title !~ '^[0-9a-f]{64}$' then
     raise exception using errcode = '42501', message = 'Freigabe nicht verfügbar.';
   end if;
   select traumasim_private.exercise_report(s, clock_timestamp()) into result
   from traumasim_private.exercise_shares sh
   join public.traumasim_sessions s on s.id = sh.session_id
   join auth.users u on u.id = sh.recipient_id and lower(u.email) = sh.recipient_email
   where sh.token_hash = sha256(decode(p_title, 'hex')) and u.id = trainer and u.email_confirmed_at is not null;
   if not found then
     raise exception using errcode = '42501', message = 'Freigabe nicht verfügbar.';
   end if;
   return result;
 end if;

 if p_action = 'list_overview' then
   return traumasim_private.list_overview(trainer, clock_timestamp());
 end if;

 if p_action = 'list' then
   select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'expires_at', s.expires_at)
     order by s.created_at desc), '[]'::jsonb) into result
   from public.traumasim_sessions s
   where s.trainer_id = trainer and s.inactive_at is null and s.expires_at > clock_timestamp();
   return result;
 end if;

 if p_action = 'list_templates' then
   select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title)
     order by t.created_at desc), '[]'::jsonb) into result
   from traumasim_private.exercise_templates t where t.trainer_id = trainer;
   return result;
 end if;

 if (p_action in ('create', 'create_empty', 'save_template') or (p_action = 'start_template' and p_title is not null))
    and (p_title is null or length(btrim(p_title)) not between 1 and 120) then
   raise exception using errcode = '22023', message = 'Der Titel muss 1 bis 120 Zeichen enthalten.';
 end if;

 if p_action = 'start_template' then
   select t.* into template from traumasim_private.exercise_templates t
   where t.id = p_session and t.trainer_id = trainer;
   if not found then
     raise exception using errcode = '42501', message = 'Vorlage nicht verfügbar.';
   end if;
   new_session_id := gen_random_uuid();
   insert into public.traumasim_sessions (id, title, trainer_id, case_key, triage_mode)
   values (new_session_id, coalesce(btrim(p_title), template.title), trainer, case when template.case_key like 'custom-%'
     then 'custom-' || new_session_id::text else template.case_key end, template.triage_mode)
   returning * into exercise;
   insert into public.traumasim_patients (session_id, patient_key, scenario_model)
   select exercise.id, p.patient_key, p.scenario_model
   from jsonb_to_recordset(template.patients) as p(patient_key text, scenario_model jsonb);
 elsif p_action = 'create_empty' then
   new_session_id := gen_random_uuid();
   insert into public.traumasim_sessions (id, title, trainer_id, case_key)
   values (new_session_id, btrim(p_title), trainer, 'custom-' || new_session_id::text)
   returning * into exercise;
 elsif p_action = 'create' then
   insert into public.traumasim_sessions (title, trainer_id)
   values (btrim(p_title), trainer) returning * into exercise;
   insert into public.traumasim_patients (session_id, patient_key)
   select exercise.id, m.patient_key from traumasim_private.models m where m.case_key = exercise.case_key;
 else
   select s.* into exercise
   from public.traumasim_sessions s
   where s.id = p_session and s.trainer_id = trainer
   for update;
   if not found then
     raise exception using errcode = '42501', message = 'Übung nicht verfügbar oder abgelaufen';
   end if;

   snapshot_time := clock_timestamp();
   exercise_active := exercise.inactive_at is null and exercise.expires_at > snapshot_time;
   if exercise_active and p_action <> 'reset_all'
      and exercise.last_reset_day < (snapshot_time at time zone 'Europe/Berlin')::date then
     if traumasim_private.reset_due_exercise(exercise.id, snapshot_time) then
       select s.* into exercise from public.traumasim_sessions s where s.id = p_session;
     end if;
   end if;
   if p_action = 'archive_report' then
     if exercise_active then
       raise exception using errcode = '22023', message = 'Der Archivbericht ist nur bei inaktiven Übungen verfügbar.';
     end if;
     return traumasim_private.exercise_report(exercise, snapshot_time);
   end if;

   if p_action = 'share_list' then
     select coalesce(jsonb_agg(jsonb_build_object('email', sh.recipient_email, 'created_at', sh.created_at)
       order by sh.created_at desc, sh.recipient_email), '[]'::jsonb) into result
     from traumasim_private.exercise_shares sh where sh.session_id = exercise.id;
     return result;
   end if;

   if p_action in ('share_create', 'share_revoke') then
     selected_email := lower(regexp_replace(p_title, '^[[:space:]]+|[[:space:]]+$', '', 'g'));
     if selected_email is null or length(selected_email) not between 3 and 254
       or position('@' in selected_email) < 2 then
       raise exception using errcode = '22023', message = 'Gib eine gültige E-Mail-Adresse an.';
     end if;
     if p_action = 'share_revoke' then
       delete from traumasim_private.exercise_shares sh
       where sh.session_id = exercise.id and sh.recipient_email = selected_email;
       return jsonb_build_object('email', selected_email, 'revoked', true);
     end if;
     select (array_agg(u.id))[1] into recipient_account
     from auth.users u
     join traumasim_private.trainers t on t.email = lower(u.email)
     where t.email = selected_email and u.email_confirmed_at is not null
     having count(*) = 1;
     if not found then
       raise exception using errcode = '22023', message = 'Für diese Adresse ist kein bestätigtes Ausbilderkonto verfügbar.';
     end if;
     share_token := traumasim_private.new_share_token();
     insert into traumasim_private.exercise_shares (session_id, recipient_id, recipient_email, token_hash, created_at)
     values (exercise.id, recipient_account, selected_email, sha256(decode(share_token, 'hex')), snapshot_time)
     on conflict (session_id, recipient_email) do update
     set recipient_id = excluded.recipient_id, token_hash = excluded.token_hash, created_at = excluded.created_at;
     return jsonb_build_object('token', share_token, 'email', selected_email);
   end if;

   if p_action in ('reactivate', 'delete_exercise') then
     if exercise_active then
       raise exception using errcode = '22023', message = 'Diese Aktion ist nur bei inaktiven Übungen möglich.';
     end if;
   elsif not exercise_active then
     raise exception using errcode = '42501', message = 'Übung nicht verfügbar oder abgelaufen';
   end if;

   if p_action in ('reset', 'pause', 'resume', 'mark_triage', 'set_patient_category') and not exists (
     select 1 from public.traumasim_patients p where p.session_id = exercise.id and p.patient_key = p_patient
   ) then
     raise exception using errcode = '22023', message = 'Patient gehört nicht zu dieser Übung';
   end if;
   case p_action
     when 'status' then null;
     when 'rename_exercise' then
       renamed_title := regexp_replace(p_title, '^[[:space:]]+|[[:space:]]+$', '', 'g');
       if renamed_title is null or length(renamed_title) not between 1 and 120 then
         raise exception using errcode = '22023', message = 'Der Titel muss 1 bis 120 Zeichen enthalten.';
       end if;
       update public.traumasim_sessions s set title = renamed_title where s.id = exercise.id
       returning s.* into exercise;
     when 'start_arrival' then
       if exercise.arrived_at is null then
         update public.traumasim_sessions s set arrived_at = snapshot_time where s.id = exercise.id
         returning s.* into exercise;
       end if;
     when 'clear_arrival' then
       update public.traumasim_sessions s set arrived_at = null where s.id = exercise.id
       returning s.* into exercise;
     when 'mark_triage' then
       update public.traumasim_patients p set first_triage_at = snapshot_time, first_triage_source = 'instructor'
       where p.session_id = exercise.id and p.patient_key = p_patient and p.first_triage_at is null;
     when 'set_patient_category' then
       perform traumasim_private.steer(exercise,p_patient,p_title::jsonb,snapshot_time);
     when 'release_review' then
       if exercise.triage_mode<>'exam' or p_title is distinct from exercise.run_no::text then
         raise exception using errcode='40001',message='Durchlauf oder Modus geändert. Bitte aktualisieren.';
       end if;
       if not exists(select 1 from traumasim_private.triage_decisions d join public.traumasim_patients p on p.id=d.patient_id where p.session_id=exercise.id) then
         raise exception 'Noch keine Sichtungsentscheidung erfasst.';
       end if;
       update public.traumasim_sessions s set review_released_at=coalesce(s.review_released_at,snapshot_time)
        where s.id=exercise.id returning s.* into exercise;
     when 'set_triage_mode' then
       if p_title is distinct from exercise.triage_mode and (exercise.triage_mode='exam' or p_title='exam')
          and (exercise.review_released_at is not null or exists(select 1 from public.traumasim_patients p
              where p.session_id=exercise.id and p.started_at is not null)) then
          raise exception 'Der Überprüfungsmodus kann nur vor dem ersten Patientenkontakt gewechselt werden. Bitte einen neuen Durchlauf starten.';
       end if;
       if p_title is null or p_title not in ('automatic', 'choose','exam') then
         raise exception using errcode = '22023', message = 'Ungültige Einstellung für die Sichtung.';
       end if;
       update public.traumasim_sessions s set triage_mode = p_title where s.id = exercise.id
       returning s.* into exercise;
     when 'save_template', 'update_template' then
       select jsonb_agg(jsonb_build_object('patient_key', p.patient_key, 'scenario_model', p.scenario_model)
         order by p.patient_key)
       into template_patients
       from public.traumasim_patients p where p.session_id = exercise.id;
       if template_patients is null then
         raise exception using errcode = '22023', message = 'Für die Vorlage wird mindestens ein Patient benötigt.';
       end if;
       if p_action = 'save_template' then
         insert into traumasim_private.exercise_templates (trainer_id, title, case_key, patients, triage_mode)
         values (trainer, btrim(p_title), exercise.case_key, template_patients, exercise.triage_mode)
         on conflict (trainer_id, title) do nothing
         returning * into template;
         if not found then
           raise exception using errcode = '22023', message = 'Eine Vorlage mit diesem Namen ist bereits vorhanden.';
         end if;
       else
         if p_patient is null or p_patient !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
           raise exception using errcode = '22023', message = 'Wähle eine gültige Vorlage aus.';
         end if;
         update traumasim_private.exercise_templates t
         set case_key = exercise.case_key, patients = template_patients, triage_mode = exercise.triage_mode
         where t.id = p_patient::uuid and t.trainer_id = trainer
         returning * into template;
         if not found then
           raise exception using errcode = '42501', message = 'Vorlage nicht verfügbar.';
         end if;
       end if;
       return jsonb_build_object('id', template.id, 'title', template.title);
     when 'close', 'reactivate' then
       archive_time := case when p_action = 'close' then snapshot_time
         else coalesce(exercise.inactive_at, exercise.expires_at) end;
       update public.traumasim_patients p
       set paused_at = greatest(p.started_at, archive_time), updated_at = snapshot_time
       where p.session_id = exercise.id and p.started_at is not null and p.paused_at is null
         and traumasim_private.elapsed(p.started_at, null, p.accumulated_pause_seconds, archive_time)
           < traumasim_private.patient_duration(traumasim_private.live_model(p.scenario_model,traumasim_private.manual_category_at(p.state,null)));
       delete from traumasim_private.exercise_team where session_id=exercise.id;
       if p_action = 'close' then
         update public.traumasim_sessions s set inactive_at = archive_time where s.id = exercise.id;
         return jsonb_build_object('id', exercise.id, 'closed', true);
       end if;
       update public.traumasim_sessions s set inactive_at = null, expires_at = snapshot_time + interval '24 hours',
         last_reset_day = (snapshot_time at time zone 'Europe/Berlin')::date
       where s.id = exercise.id returning s.* into exercise;
     when 'delete_exercise' then
       delete from public.traumasim_sessions s where s.id = exercise.id;
       return jsonb_build_object('id', exercise.id, 'deleted', true);
     when 'reset', 'reset_all' then
       if p_action='reset_all' then
         if p_title is not null and p_title<>exercise.run_no::text then
           raise exception using errcode='40001',message='Der Durchlauf wurde bereits gewechselt. Bitte aktualisieren.';
         end if;
         perform traumasim_private.finish_run(exercise,snapshot_time,'manual');
       else
         insert into traumasim_private.exercise_events(session_id,run_no,entry)
         values (exercise.id,exercise.run_no,jsonb_build_object('at',snapshot_time,'path',array['patient',p_patient],
           'value','Einzelner Patientenverlauf zurückgesetzt'));
       end if;
       perform traumasim_private.reset_patient_runs(exercise.id,
         case when p_action = 'reset' then p_patient end, snapshot_time);
       if p_action = 'reset_all' then
         update public.traumasim_sessions s set arrived_at = null,
           last_reset_day = (snapshot_time at time zone 'Europe/Berlin')::date where s.id = exercise.id
         returning s.* into exercise;
       end if;
     when 'pause' then
       update public.traumasim_patients
       set paused_at = snapshot_time, updated_at = snapshot_time
       where session_id = exercise.id and patient_key = p_patient
         and started_at is not null and paused_at is null
         and traumasim_private.elapsed(started_at, paused_at, accumulated_pause_seconds, snapshot_time)
           < traumasim_private.patient_duration(traumasim_private.live_model(scenario_model,traumasim_private.manual_category_at(state,null)));
     when 'resume' then
       update public.traumasim_patients
       set accumulated_pause_seconds = accumulated_pause_seconds + extract(epoch from (snapshot_time - paused_at)),
           state = jsonb_set(state, '{monitor_pauses}', coalesce(state->'monitor_pauses', '[]'::jsonb)
             || jsonb_build_array(jsonb_build_object(
               'at', extract(epoch from (paused_at - started_at)) - accumulated_pause_seconds,
               'duration', extract(epoch from (snapshot_time - paused_at))
             ))),
           paused_at = null, updated_at = snapshot_time
       where session_id = exercise.id and patient_key = p_patient and paused_at is not null;
     else raise exception using errcode = '22023', message = 'Unbekannte Übungsaktion';
   end case;
   if p_action in ('pause','resume') and found then
     insert into traumasim_private.exercise_events(session_id,run_no,entry)
     values(exercise.id,exercise.run_no,jsonb_build_object('at',snapshot_time,'path',array['patient',p_patient],
       'value',case when p_action='pause' then 'Verlauf pausiert' else 'Verlauf fortgesetzt' end));
   end if;
 end if;

 snapshot_time := clock_timestamp();
 select jsonb_agg(jsonb_build_object(
   'id', p.patient_key,'triage_mode',exercise.triage_mode,
   'identity', p.identity_profile,
   'code', traumasim_private.patient_code(exercise.id, p.patient_key, exercise.signing_key),
   'preview_code', traumasim_private.preview_code(exercise.id, p.patient_key, exercise.signing_key),
   'model', patient_model.model - 'builtin_voice_stages',
   'voice_stages', patient_model.model->'builtin_voice_stages',
   'revision', p.revision,
   'category_version', coalesce(jsonb_array_length(p.state->'category_changes'),0),
   'manual_category', steering.category,
   'live_voice', traumasim_private.manual_voice(live.model,p.patient_key),
   'live_vitals', case when live_survey.category not in ('black','unaffected','affected') then live_vitals.sample end,
   'primary_survey', traumasim_private.primary_survey(live.model, p.patient_key,
     live_survey.category, live_vitals.sample, live_survey.bp),
   'station_stories', case when initial_story.payload is not null then jsonb_build_object(
     'before', initial_story.payload - 'additional',
     'after', case when patient_model.model->'progression'->>'to' is not null
       then traumasim_private.station_story(patient_model.model, p.patient_key,
         patient_model.model->'progression'->>'to') - 'additional' end,
     'reduced_responsiveness', case when patient_model.model->>'car_profile' in ('critical','red-ex','urgent-red')
       or patient_model.model->'nibpFastCycle' = 'true'::jsonb then
       traumasim_private.station_story(patient_model.model, p.patient_key, 'red', 12) - 'additional' end,
     'low_responsiveness', case when patient_model.model->>'car_profile' in ('critical','red-ex','urgent-red')
       or patient_model.model->'nibpFastCycle' = 'true'::jsonb then
       traumasim_private.station_story(patient_model.model, p.patient_key, 'red', 8) - 'additional' end,
     'additional', initial_story.payload->'additional'
   ) end,
   'custom', p.scenario_model is not null,
   'elapsed', floor(t.seconds),
   'first_contact_at', p.started_at,
   'first_triage_at', p.first_triage_at,
   'first_triage_source', p.first_triage_source,
   'first_care_at', p.first_care_at,
   'first_support_at', p.first_support_at,
   'first_conversation_at', p.first_conversation_at,
   'first_conversation_seconds', floor(extract(epoch from (p.first_conversation_at - exercise.arrived_at))),
   'first_finding_at', p.first_finding_at,
   'first_support_seconds', floor(extract(epoch from (p.first_support_at - exercise.arrived_at))),
   'first_finding_seconds', floor(extract(epoch from (p.first_finding_at - exercise.arrived_at))),
   'triage_decisions', traumasim_private.decision_timeline(p.id),
   'first_contact_seconds', floor(extract(epoch from (p.started_at - exercise.arrived_at))),
   'first_care_seconds', floor(extract(epoch from (p.first_care_at - exercise.arrived_at))),
   'first_triage_seconds', floor(extract(epoch from (p.first_triage_at - exercise.arrived_at))),
   'category', case when p.started_at is not null or steering.category is not null then live_survey.category end,
   'status', case when p.started_at is null then 'ready'
     when t.seconds >= limit_time.duration then 'finished' when p.paused_at is not null then 'paused' else 'running' end
 ) order by p.patient_key) into result
 from public.traumasim_patients p
 left join traumasim_private.models m on m.case_key = exercise.case_key and m.patient_key = p.patient_key
 cross join lateral (select traumasim_private.builtin_clinical_view(p.patient_key, coalesce(p.scenario_model, m.model)) as model) patient_model
 cross join lateral (select case when p.patient_key like any (array['car-%', 'truck-%', 'object-%'])
   then traumasim_private.station_story(patient_model.model, p.patient_key,
     coalesce(patient_model.model->'progression'->>'from',
       traumasim_private.patient_category(patient_model.model, p.patient_key, true, 0,
         traumasim_private.vitals(patient_model.model, 0))))
   end as payload) initial_story
 cross join lateral (select traumasim_private.manual_category_at(p.state,null) as category) steering
 cross join lateral (select traumasim_private.live_model(patient_model.model,steering.category) as model) live
 cross join lateral (select traumasim_private.patient_duration(live.model) as duration) limit_time
 cross join lateral (select least(limit_time.duration,
   traumasim_private.elapsed(p.started_at, p.paused_at, p.accumulated_pause_seconds, snapshot_time)) as seconds) t
 cross join lateral (select traumasim_private.live_vitals(patient_model.model,steering.category,t.seconds) as sample,
   case when patient_model.model->'nibpFastCycle' = 'true'::jsonb then 180 else 300 end as bp_interval) live_vitals
 cross join lateral (select
   coalesce(steering.category,traumasim_private.patient_category(patient_model.model, p.patient_key, p.scenario_model is not null,
     t.seconds, live_vitals.sample)) as category,
   case when steering.category is not null then live_vitals.sample
     when t.seconds >= 70 then traumasim_private.vitals(patient_model.model,
       70 + floor((t.seconds - 70) / live_vitals.bp_interval) * live_vitals.bp_interval) end as bp
 ) live_survey
 where p.session_id = exercise.id;
 return jsonb_build_object('id', exercise.id, 'title', exercise.title, 'case', exercise.case_key,
   'expires_at', exercise.expires_at, 'patients', coalesce(result, '[]'::jsonb), 'triage_mode', exercise.triage_mode,'review_released_at',exercise.review_released_at,
   'arrived_at', exercise.arrived_at, 'server_time', snapshot_time,'run_no',exercise.run_no,
   'join_code', traumasim_private.exercise_code(exercise.id, exercise.case_key, exercise.signing_key));
end;
$$;

create or replace function traumasim_private.create_custom(p_scenario jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 trainer uuid := traumasim_private.require_trainer();
 exercise_id uuid := gen_random_uuid();
 title text := btrim(p_scenario->>'title');
 models jsonb := p_scenario->'patients';
 model jsonb;
 points jsonb;
 point jsonb;
 field text;
 point_index integer;
 patient_index integer := 0;
begin
 if jsonb_typeof(p_scenario) is distinct from 'object' or octet_length(p_scenario::text) > 200000
    or jsonb_typeof(p_scenario->'title') is distinct from 'string'
    or length(title) not between 1 and 120 or jsonb_typeof(models) is distinct from 'array' then
   raise exception using errcode = '22023', message = 'Der Szenarioentwurf ist ungültig.';
 end if;
 if jsonb_array_length(models) not between 1 and 30 then
   raise exception using errcode = '22023', message = 'Eine Übung benötigt 1 bis 30 Patienten.';
 end if;

 insert into public.traumasim_sessions (id, title, case_key, trainer_id)
 values (exercise_id, title, 'custom-' || exercise_id::text, trainer);
 for model in select value from jsonb_array_elements(models) loop
   patient_index := patient_index + 1;
   points := model->'points';
   if jsonb_typeof(model->'name') is distinct from 'string' or length(btrim(model->>'name')) not between 1 and 100
      or jsonb_typeof(points) is distinct from 'array' then
     raise exception using errcode = '22023', message = 'Jeder Patient benötigt einen Namen und Vitalwerte.';
   end if;
   if jsonb_array_length(points) <> 6 then
     raise exception using errcode = '22023', message = 'Die Vitalwerte benötigen sechs Zeitpunkte von Minute 0 bis 25.';
   end if;
   foreach field in array array['unaffected','affected', 'black'] loop
     if model ? field and jsonb_typeof(model->field) <> 'boolean' then
       raise exception using errcode = '22023', message = 'Die Kennzeichen für die Rollen sind ungültig.';
     end if;
   end loop;
   if (select count(*) from unnest(array['unaffected','affected','black']) as f where model->f='true'::jsonb)>1 then
     raise exception using errcode = '22023', message = 'Wähle genau eine Sichtungsvorgabe pro Person.';
   end if;
   foreach field in array array['intro', 'story', 'questions', 'secret', 'triageReason'] loop
     if model ? field and (jsonb_typeof(model->field) <> 'string' or length(model->>field) > 2000) then
       raise exception using errcode = '22023', message = 'Patiententexte dürfen bis zu 2000 Zeichen enthalten.';
     end if;
   end loop;
   if model ? 'condition' then
     if jsonb_typeof(model->'condition') <> 'array' then
       raise exception using errcode = '22023', message = 'Der Zustand benötigt vier kurze Verlaufstexte.';
     end if;
     if jsonb_array_length(model->'condition') <> 4 or exists (
       select 1 from jsonb_array_elements(model->'condition') as stage(value)
       where jsonb_typeof(stage.value) <> 'string' or length(stage.value #>> '{}') > 2000
     ) then
       raise exception using errcode = '22023', message = 'Der Zustand benötigt vier kurze Verlaufstexte.';
     end if;
   end if;
   for point_index in 0..5 loop
     point := points->point_index;
     if point->'t' is distinct from to_jsonb(point_index * 5) then
       raise exception using errcode = '22023', message = 'Vitalwerte bitte für die Minuten 0, 5, 10, 15, 20 und 25 angeben.';
     end if;
     foreach field in array array['s','d','h','r','o','g'] loop
       if jsonb_typeof(point->field) is distinct from 'number'
          or (point->>field)::numeric not between 0 and 350 then
         raise exception using errcode = '22023', message = 'Ein Vitalwert fehlt oder liegt außerhalb des Eingabebereichs.';
       end if;
     end loop;
     if (point->>'d')::numeric > (point->>'s')::numeric then
       raise exception using errcode = '22023', message = 'Der diastolische Druck darf den systolischen Druck nicht überschreiten.';
     end if;
     if (point->>'g')::numeric <> trunc((point->>'g')::numeric) then
       raise exception using errcode = '22023', message = 'GCS muss eine ganze Zahl zwischen 3 und 15 sein.';
     end if;
     if (point->>'o')::numeric > 100 or (point->>'g')::numeric not between 3 and 15 then
       raise exception using errcode = '22023', message = 'SpO₂ muss zwischen 0 und 100, GCS zwischen 3 und 15 liegen.';
     end if;
   end loop;
   insert into public.traumasim_patients (session_id, patient_key, scenario_model)
   values (exercise_id, 'patient-' || lpad(patient_index::text, 2, '0'), jsonb_build_object(
     'name', btrim(model->>'name'), 'intro', coalesce(model->>'intro', ''),
     'story', coalesce(model->>'story', ''), 'questions', coalesce(model->>'questions', ''),
     'secret', coalesce(model->>'secret', ''), 'walkable', model->'walkable' = 'true'::jsonb,
     'points', points, 'condition', model->'condition', 'triageReason', model->>'triageReason',
     'unaffected', coalesce(model->'unaffected' = 'true'::jsonb, false),
     'affected', coalesce(model->'affected' = 'true'::jsonb, false),
     'black', coalesce(model->'black' = 'true'::jsonb, false),
     'nibpFastCycle', coalesce(model->'nibpFastCycle' = 'true'::jsonb, false)
   ));
 end loop;
 return traumasim_private.trainer('status', exercise_id);
end;
$$;

create or replace function traumasim_private.book_bus(p_capacity integer, p_session uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 trainer uuid := traumasim_private.require_trainer();
 template traumasim_private.bus_templates%rowtype;
 exercise public.traumasim_sessions%rowtype;
 patient_prefix text := 'bus-' || p_capacity::text || '-';
begin
 select * into template from traumasim_private.bus_templates where capacity = p_capacity;
 if not found then
   raise exception using errcode = '22023', message = 'Wähle einen Bus mit 5 oder 10 Personen.';
 end if;

 if p_session is null then
   exercise.id := gen_random_uuid();
   insert into public.traumasim_sessions (id, title, case_key, trainer_id)
   values (exercise.id, template.title, 'custom-' || exercise.id::text, trainer);
 else
   select s.* into exercise from public.traumasim_sessions s
   where s.id = p_session and s.trainer_id = trainer and s.inactive_at is null
     and s.expires_at > clock_timestamp() for update;
   if not found or exercise.expires_at <= clock_timestamp() then
     raise exception using errcode = '42501', message = 'Übung nicht verfügbar oder abgelaufen';
   end if;
   if exists (select 1 from public.traumasim_patients p
     where p.session_id = exercise.id and p.patient_key like patient_prefix || '%') then
     raise exception using errcode = '22023', message = 'Diese Busvariante ist bereits gebucht.';
   end if;
   if (select count(*) from public.traumasim_patients p where p.session_id = exercise.id) + p_capacity > 30 then
     raise exception using errcode = '22023', message = 'Eine Übung unterstützt insgesamt bis zu 30 Patienten.';
   end if;
 end if;

 insert into public.traumasim_patients (session_id, patient_key, scenario_model)
 select exercise.id, patient_prefix || lpad(passenger.position::text, 2, '0'),
   passenger.model || jsonb_build_object(
     'name', 'Bus ' || p_capacity::text || ' · ' || (passenger.model->>'name'),
     'bus_briefing', template.briefing)
 from jsonb_array_elements(template.patients) with ordinality as passenger(model, position);
 return traumasim_private.trainer('status', exercise.id);
end;
$$;

create or replace function traumasim_private.book_car(p_config jsonb, p_session uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 trainer uuid := traumasim_private.require_trainer();
 exercise public.traumasim_sessions%rowtype;
 station_kind text := case when p_config ? 'kind' then p_config->>'kind' else 'car' end;
 station_prefix text := station_kind || '-';
 station_name text;
 seats text[];
 seat_names text[] := array['Fahrerplatz','Beifahrerplatz','hinten links','hinten Mitte','hinten rechts'];
 occupants jsonb := p_config->'occupants';
 vehicle text := nullif(btrim(p_config->>'vehicle'), '');
 vehicle_description text := case when station_kind in ('car', 'truck')
   then nullif(btrim(p_config->>'vehicle_description'), '') end;
 existing_vehicle_description text;
 object_type text := p_config->>'object_type';
 object_position text := p_config->>'object_position';
 object_name text;
 object_location text;
 person jsonb;
 car_no integer;
 person_no bigint;
 last_person_no bigint := 0;
 last_booked_person_no bigint;
 car_label text;
 person_label text;
 seat_name text;
 profile text;
 transition_minute integer;
 progression jsonb;
 entrapment text;
 location_description text;
 station_patient_key text;
 injury text;
 points jsonb;
 edit_car boolean := coalesce(p_config ? 'car_number', false);
 edit_version integer;
 existing_count integer := 0;
 has_started boolean;
 retain_person boolean;
 patient_model jsonb;
begin
 if jsonb_typeof(p_config) is distinct from 'object'
    or octet_length(p_config::text) > 12000
    or length(vehicle) > 200
    or jsonb_typeof(occupants) is distinct from 'array' then
   raise exception using errcode = '22023', message = 'Die Stationskonfiguration ist ungültig.';
 end if;
 case station_kind
   when 'car' then
     station_name := 'Pkw';
     seats := array['driver','front','rear-left','rear-center','rear-right'];
   when 'truck' then
     station_name := 'Lkw';
     seats := array['driver','front'];
   when 'object' then
     station_name := 'Einklemmung';
     seats := array['patient'];
     seat_names := array['Einklemmung'];
     object_name := case object_type
       when 'beam' then 'einem Betonträger'
       when 'skip' then 'einer Mulde'
       when 'car' then 'einem Pkw'
       when 'car-bike' then 'einem Pkw'
       when 'truck' then 'einem Lkw'
       when 'bus' then 'einem Bus'
       when 'machine' then 'einer Maschine'
     end;
     object_location := case object_position
       when 'under' then 'unter ' || object_name
         || case when object_type = 'car-bike' then ' neben einem Fahrrad' else '' end
       when 'between' then 'zwischen ' || object_name
         || case when object_type = 'car-bike' then ' und einem Fahrrad' else ' und einem Hindernis' end
     end;
     if object_location is null then
       raise exception using errcode = '22023', message = 'Wähle ein Objekt und die Lage der Einklemmung.';
     end if;
   else
     raise exception using errcode = '22023', message = 'Die Stationsart ist ungültig.';
 end case;
 if station_kind in ('car', 'truck') and (jsonb_typeof(p_config->'vehicle_description') not in ('string', 'null')
    or length(vehicle_description) > 120) then
   raise exception using errcode = '22023', message = 'Die Fahrzeugbeschreibung darf bis zu 120 Zeichen enthalten.';
 end if;
 if jsonb_array_length(occupants) not between 1 and cardinality(seats) then
   raise exception using errcode = '22023', message = case station_kind
     when 'car' then 'Wähle mindestens einen und höchstens fünf besetzte Sitzplätze.'
     when 'truck' then 'Wähle mindestens einen und höchstens zwei besetzte Sitzplätze.'
     else 'Eine Einklemmung an einem Objekt benötigt genau einen Patienten.'
   end;
 end if;
 if (select count(distinct item->>'seat') from jsonb_array_elements(occupants) item) <> jsonb_array_length(occupants) then
   raise exception using errcode = '22023', message = 'Jeder Sitzplatz darf nur einmal besetzt sein.';
 end if;
 if edit_car and (p_session is null or coalesce(p_config->>'car_number', '') !~ '^[1-9][0-9]?$'
    or coalesce(p_config->>'edit_version', '') !~ '^[0-9]{1,9}$') then
   raise exception using errcode = '22023', message = 'Die Stationsauswahl ist ungültig.';
 end if;

 if p_session is null then
   exercise.id := gen_random_uuid();
   insert into public.traumasim_sessions (id, title, case_key, trainer_id)
   values (exercise.id, case when station_kind = 'object' then 'Einklemmung an einem Objekt'
     else station_name || '-Lage' end, 'custom-' || exercise.id::text, trainer);
 else
   select s.* into exercise from public.traumasim_sessions s
   where s.id = p_session and s.trainer_id = trainer and s.inactive_at is null
     and s.expires_at > clock_timestamp() for update;
   if not found or exercise.expires_at <= clock_timestamp() then
     raise exception using errcode = '42501', message = 'Übung nicht verfügbar oder abgelaufen';
   end if;
 end if;

 if edit_car then
   car_no := (p_config->>'car_number')::integer;
   select count(*), bool_or(p.started_at is not null),
          max(coalesce((p.scenario_model->>'car_edit_version')::integer, 0)),
          max(greatest((p.scenario_model->>'car_patient_number')::bigint,
                       (p.scenario_model->>'car_patient_sequence')::bigint)),
          max(p.scenario_model->>'car_vehicle_description')
   into existing_count, has_started, edit_version, last_person_no, existing_vehicle_description
   from public.traumasim_patients p
   where p.session_id = exercise.id and p.patient_key like station_prefix || '%'
     and (p.scenario_model->>'car_number')::integer = car_no;
   if existing_count = 0 then
     raise exception using errcode = '22023', message = 'Die Station wurde in dieser Übung nicht gefunden.';
   end if;
   if has_started then
     raise exception using errcode = '22023', message = 'Setze die gestarteten Patienten dieser Station zuerst zurück.';
   end if;
   if edit_version <> (p_config->>'edit_version')::integer then
     raise exception using errcode = '40001', message = 'Die Station wurde zwischenzeitlich bearbeitet. Öffne die Bearbeitung erneut.';
   end if;
   -- Older clients only submit the Lage field when editing.
   if station_kind in ('car', 'truck') and not (p_config ? 'vehicle_description') then
     vehicle_description := existing_vehicle_description;
   end if;
   if (select count(item->>'patient_number') <> count(distinct item->>'patient_number')
       from jsonb_array_elements(occupants) item) then
     raise exception using errcode = '22023', message = 'Jeder vorhandene Insasse darf nur einmal ausgewählt werden.';
   end if;
   -- Keep the highest assigned number on every remaining occupant so deleted QR links stay invalid.
   select last_person_no + count(*) into last_booked_person_no
   from jsonb_array_elements(occupants) item where item->>'patient_number' is null;
   edit_version := edit_version + 1;
 else
   edit_version := 0;
   last_booked_person_no := jsonb_array_length(occupants);
   select coalesce(max((p.scenario_model->>'car_number')::integer), 0) + 1 into car_no
   from public.traumasim_patients p where p.session_id = exercise.id and p.patient_key like station_prefix || '%';
 end if;
 if (select count(*) from public.traumasim_patients p where p.session_id = exercise.id)
    - existing_count + jsonb_array_length(occupants) > 30 then
   raise exception using errcode = '22023', message = 'Eine Übung unterstützt insgesamt bis zu 30 Patienten.';
 end if;
 car_label := lpad(car_no::text, 2, '0');

 if edit_car then
   delete from public.traumasim_patients p
   where p.session_id = exercise.id and p.patient_key like station_prefix || '%'
     and (p.scenario_model->>'car_number')::integer = car_no
     and not exists (select 1 from jsonb_array_elements(occupants) item
                     where item->>'patient_number' = p.scenario_model->>'car_patient_number');
 end if;

 for person in select value from jsonb_array_elements(occupants)
   order by array_position(seats, value->>'seat') loop
   seat_name := seat_names[array_position(seats, person->>'seat')];
   profile := person->>'profile';
   if station_kind = 'object' then
     entrapment := case person->>'entrapment'
       when 'left-arm' then 'mit dem linken Arm'
       when 'right-arm' then 'mit dem rechten Arm'
       when 'both-arms' then 'mit beiden Armen'
       when 'left-leg' then 'mit dem linken Bein'
       when 'right-leg' then 'mit dem rechten Bein'
       when 'both-legs' then 'mit beiden Beinen'
     end;
     location_description := format('Die Person ist %s %s eingeklemmt.', entrapment, object_location);
   else
     entrapment := case person->>'entrapment'
       when 'none' then 'frei zugänglich, keine Einklemmung'
       when 'enclosed' then 'eingeschlossen, Ausstieg versperrt'
       when 'door' then 'im Bereich von Tür und B-Säule eingeklemmt'
       when 'footwell' then 'mit einem Bein im deformierten Fußraum eingeklemmt'
       when 'dashboard' then 'zwischen Sitz und Armaturenbrett eingeklemmt'
       when 'roof' then 'im Bereich von Dach und Sitz eingeklemmt'
     end;
     location_description := format('Sitzplatz %s, %s.', seat_name, entrapment);
   end if;
   if profile='unaffected' and (station_kind='object' or person->>'entrapment' is distinct from 'none') then
     raise exception using errcode='22023',message='Nicht betroffene Personen müssen frei zugänglich sein.';
   end if;
   if seat_name is null or profile is null or profile not in ('unaffected','affected','black','minor','urgent','critical','green-yellow','urgent-red','red-ex')
      or entrapment is null or length(coalesce(person->>'injury', '')) > 400 then
     raise exception using errcode = '22023', message = 'Sitzplatz, Verletzungsprofil oder Befreiungslage sind ungültig.';
   end if;
   progression := null;
   if profile in ('green-yellow','urgent-red','red-ex') then
     if coalesce(person->>'transition_minute', '') !~ '^([1-9]|[1-3][0-9]|4[0-4])$' then
       raise exception using errcode = '22023', message = 'Der Wechsel muss zwischen Minute 1 und 44 liegen.';
     end if;
     transition_minute := (person->>'transition_minute')::integer;
     progression := jsonb_build_object('at_seconds', transition_minute * 60,
       'from', case profile when 'green-yellow' then 'green' when 'urgent-red' then 'yellow' else 'red' end,
       'to', case profile when 'green-yellow' then 'yellow' when 'urgent-red' then 'red' else 'black' end);
   end if;
   injury := coalesce(nullif(btrim(person->>'injury'), ''), case profile
     when 'unaffected' then 'Ich habe den Unfall gesehen und helfe hier mit. Mir geht es gut.'
     when 'affected' then 'Keine Verletzung in dieser Übungsrolle. Die Person ist aufgewühlt.'
     when 'black' then 'Die Person reagiert nicht auf Ansprache.'
     when 'minor' then 'Die Person ist orientiert und klagt über eine schmerzhafte Prellung.'
     when 'urgent' then 'Die Person klagt über starke Schmerzen an einer Extremität. Verdacht auf eine Fraktur.'
     when 'urgent-red' then 'Die Person ist zunächst orientiert und klagt über Schmerzen nach einem Anprall.'
     when 'green-yellow' then 'Beim Aufprall ist mein Unterschenkel gegen den Sitz vor mir gestoßen. Ein paar Schritte gingen noch, aber es tut weh.'
     else 'Die Person ist blass, antwortet verzögert und wirkt zunehmend benommen.'
   end);

   if progression is not null then
     select jsonb_agg(jsonb_build_object('t', minute, 's', systolic, 'd', diastolic,
       'h', pulse, 'r', breaths, 'o', saturation, 'g', gcs) order by minute)
     into points from (values
       ('green-yellow', 0, 123, 78, 84, 17, 99, 15),
       ('green-yellow', 5, 127, 80, 100, 21, 99, 15),
       ('green-yellow', 10, 128, 80, 104, 22, 99, 15),
       ('green-yellow', 15, 130, 82, 107, 23, 98, 15),
       ('green-yellow', 20, 130, 82, 109, 23, 98, 15),
       ('green-yellow', 25, 130, 82, 110, 24, 98, 15),
       ('urgent-red', 0, 128, 78, 88, 18, 99, 15),
       ('urgent-red', 5, 100, 65, 120, 26, 97, 15),
       ('urgent-red', 10, 89, 55, 128, 30, 95, 14),
       ('urgent-red', 15, 81, 51, 136, 32, 94, 13),
       ('urgent-red', 20, 75, 46, 141, 33, 93, 12),
       ('urgent-red', 25, 68, 42, 146, 34, 92, 11),
       ('red-ex', 0, 92, 59, 126, 28, 95, 13),
       ('red-ex', 5, 78, 49, 136, 32, 94, 12),
       ('red-ex', 10, 65, 40, 146, 34, 92, 10),
       ('red-ex', 15, 55, 35, 150, 28, 90, 8),
       ('red-ex', 20, 45, 30, 108, 14, 86, 6),
       ('red-ex', 25, 42, 28, 48, 6, 80, 4)
     ) as sample(template, minute, systolic, diastolic, pulse, breaths, saturation, gcs)
     where template = profile;
   elsif profile = 'critical' then
     select jsonb_agg(jsonb_build_object('t', minute,'s', systolic,'d', diastolic,
       'h', pulse,'r', breaths,'o', saturation,'g', gcs) order by minute)
     into points from (values
       (0, 94, 62, 122, 26, 98, 14), (5, 90, 58, 127, 28, 98, 14),
       (10, 86, 54, 131, 29, 97, 13), (15, 83, 52, 134, 30, 97, 13),
       (20, 80, 51, 136, 30, 96, 12), (25, 78, 49, 138, 31, 96, 12)
     ) as sample(minute,systolic,diastolic,pulse,breaths,saturation,gcs);
   elsif profile = 'black' then
     select jsonb_agg(jsonb_build_object('t', minute, 's', 0, 'd', 0, 'h', 0, 'r', 0, 'o', 0, 'g', 3)
       order by minute)
     into points from generate_series(0, 25, 5) minute;
   else
     select jsonb_agg(jsonb_build_object('t', minute, 's', 125, 'd', 80,
       'h', case when profile = 'urgent' then 103 else 86 end,
       'r', case when profile = 'urgent' then 22 else 17 end,
       'o', 98, 'g', 15) order by minute)
     into points from generate_series(0, 25, 5) minute;
   end if;

   retain_person := edit_car and person->>'patient_number' is not null;
   if retain_person then
     if person->>'patient_number' !~ '^[1-9][0-9]{0,9}$' then
       raise exception using errcode = '22023', message = 'Die Patientennummer ist ungültig.';
     end if;
     person_no := (person->>'patient_number')::bigint;
   else
     last_person_no := last_person_no + 1;
     person_no := last_person_no;
   end if;
   person_label := lpad(person_no::text, greatest(2, length(person_no::text)), '0');
   station_patient_key := station_prefix || car_label || '-' || person_label;
   patient_model := jsonb_build_object(
     'name', format('%s %s · Patient %s', station_name, car_label, person_label)
       || case when station_kind = 'object' then '' else ' · ' || seat_name end,
     'intro', concat_ws(' ', case when vehicle_description is not null then
       format('Fahrzeug: %s. Lage: %s.', rtrim(vehicle_description, '.'), coalesce(rtrim(vehicle, '.'), 'Vor Ort erkunden'))
       when vehicle is not null then rtrim(vehicle, '.') || '.'
       when station_kind <> 'object' then 'Fahrzeuglage vor Ort erkunden.' end, location_description),
     'story', injury,
     'questions', '',
     'secret', case when station_kind = 'object' then format('%s %s · %s %s', station_name, car_label, location_description, injury)
       else format('%s %s · %s · %s. %s', station_name, car_label, seat_name, entrapment, injury) end,
     'car_number', car_no, 'car_patient_number', person_no, 'car_patient_sequence', last_booked_person_no,
     'car_vehicle', vehicle,
     'car_seat', person->>'seat', 'car_profile', profile, 'car_entrapment', person->>'entrapment',
     'car_injury', nullif(btrim(person->>'injury'), ''), 'car_edit_version', edit_version,
     'unaffected',profile = 'unaffected', 'affected', profile = 'affected', 'black', profile = 'black', 'walkable', profile in ('affected','minor'),
     'nibpFastCycle', profile in ('critical','urgent-red','red-ex'),
     'progression', progression, 'points', points
   );
   if profile = 'red-ex' then
     patient_model := patient_model || jsonb_build_object('terminal_curve', true);
   end if;
   if station_kind <> 'car' then
     patient_model := patient_model || jsonb_build_object('station_kind', station_kind);
   end if;
   if station_kind = 'object' then
     patient_model := patient_model || jsonb_build_object('object_type', object_type, 'object_position', object_position);
   elsif vehicle_description is not null then
     patient_model := patient_model || jsonb_build_object('car_vehicle_description', vehicle_description);
   end if;
   if retain_person then
     update public.traumasim_patients p
     set scenario_model = patient_model, updated_at = clock_timestamp()
     where p.session_id = exercise.id and p.patient_key = station_patient_key
       and (p.scenario_model->>'car_number')::integer = car_no;
     if not found then
       raise exception using errcode = '22023', message = 'Eine Person wurde an dieser Station nicht gefunden.';
     end if;
   else
     insert into public.traumasim_patients (session_id, patient_key, scenario_model)
     values (exercise.id, station_patient_key, patient_model);
   end if;
 end loop;
 return traumasim_private.trainer('status', exercise.id);
end;
$$;

-- Keep the privileged implementations out of PostgREST's exposed schema.
create or replace function public.traumasim_join(p_code text)
returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.join_exercise(p_code);
$$;

create or replace function public.traumasim_student(
 p_case text, p_patient text, p_code text, p_start_revision integer default null
) returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.student(p_case, p_patient, p_code, p_start_revision);
$$;

create or replace function public.traumasim_student_assess(
 p_case text, p_patient text, p_code text, p_selection text, p_seen_revision integer
) returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.student_assess(p_case, p_patient, p_code, p_selection, p_seen_revision);
$$;

create or replace function public.traumasim_student_mark_triage(
 p_case text, p_patient text, p_code text, p_seen_revision integer
) returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.student_mark_triage(p_case, p_patient, p_code, p_seen_revision);
$$;

create or replace function public.traumasim_student_mark_triage(
 p_case text, p_patient text, p_code text, p_seen_revision integer, p_source text
) returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.student_mark_triage(p_case, p_patient, p_code, p_seen_revision, p_source);
$$;

create or replace function public.traumasim_student_record_choice(
 p_case text, p_patient text, p_code text, p_seen_revision integer, p_selection text, p_event_id uuid
) returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.student_record_choice(p_case, p_patient, p_code, p_seen_revision, p_selection, p_event_id);
$$;

create or replace function public.traumasim_student_mark_care(
 p_case text, p_patient text, p_code text, p_seen_revision integer, p_action text
) returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.student_mark_care(p_case, p_patient, p_code, p_seen_revision, p_action);
$$;

create or replace function public.traumasim_student_mark_care(
 p_case text, p_patient text, p_code text, p_seen_revision integer
) returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.student_mark_care(p_case, p_patient, p_code, p_seen_revision);
$$;

create or replace function public.traumasim_trainer(
 p_action text default 'list', p_session uuid default null, p_patient text default null, p_title text default null
) returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.trainer(p_action, p_session, p_patient, p_title);
$$;

create or replace function public.traumasim_create_custom(p_scenario jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.create_custom(p_scenario);
$$;

create or replace function public.traumasim_book_bus(p_capacity integer, p_session uuid default null)
returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.book_bus(p_capacity, p_session);
$$;

create or replace function public.traumasim_book_car(p_config jsonb, p_session uuid default null)
returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.book_car(p_config, p_session);
$$;

revoke all on all functions in schema traumasim_private from public, anon, authenticated;
revoke all on function public.traumasim_book_car(jsonb, uuid) from public, anon, authenticated;
revoke all on function public.traumasim_book_bus(integer, uuid) from public, anon, authenticated;
revoke all on function public.traumasim_create_custom(jsonb) from public, anon, authenticated;
revoke all on function public.traumasim_join(text) from public, anon, authenticated;
revoke all on function public.traumasim_student(text, text, text, integer) from public, anon, authenticated;
revoke all on function public.traumasim_student_assess(text, text, text, text, integer) from public, anon, authenticated;
revoke all on function public.traumasim_student_mark_triage(text, text, text, integer) from public, anon, authenticated;
revoke all on function public.traumasim_student_mark_triage(text, text, text, integer, text) from public, anon, authenticated;
revoke all on function public.traumasim_student_mark_care(text, text, text, integer) from public, anon, authenticated;
revoke all on function public.traumasim_trainer(text, uuid, text, text) from public, anon, authenticated;
revoke all on function traumasim_private.action_snapshot(text,text,text,integer,text),
 traumasim_private.decision_timeline(uuid), traumasim_private.student_mark_care(text,text,text,integer,text),
 public.traumasim_student_mark_care(text,text,text,integer,text),
 traumasim_private.student_record_choice(text,text,text,integer,text,uuid),
 public.traumasim_student_record_choice(text,text,text,integer,text,uuid) from public, anon, authenticated;
grant execute on function traumasim_private.student_mark_care(text,text,text,integer,text),
 public.traumasim_student_mark_care(text,text,text,integer,text),
 traumasim_private.student_record_choice(text,text,text,integer,text,uuid),
 public.traumasim_student_record_choice(text,text,text,integer,text,uuid) to anon, authenticated;
grant usage on schema traumasim_private to anon, authenticated;
grant execute on function traumasim_private.join_exercise(text) to anon, authenticated;
grant execute on function public.traumasim_join(text) to anon, authenticated;
grant execute on function traumasim_private.student(text, text, text, integer) to anon, authenticated;
grant execute on function traumasim_private.trainer(text, uuid, text, text) to authenticated;
grant execute on function public.traumasim_student(text, text, text, integer) to anon, authenticated;
grant execute on function traumasim_private.student_assess(text, text, text, text, integer),
 public.traumasim_student_assess(text, text, text, text, integer) to anon, authenticated;
grant execute on function traumasim_private.student_mark_triage(text, text, text, integer),
 public.traumasim_student_mark_triage(text, text, text, integer) to anon, authenticated;
grant execute on function traumasim_private.student_mark_triage(text, text, text, integer, text),
 public.traumasim_student_mark_triage(text, text, text, integer, text) to anon, authenticated;
grant execute on function traumasim_private.student_mark_care(text, text, text, integer), public.traumasim_student_mark_care(text, text, text, integer) to anon, authenticated;
grant execute on function traumasim_private.create_custom(jsonb) to authenticated;
grant execute on function traumasim_private.book_bus(integer, uuid), public.traumasim_book_bus(integer, uuid) to authenticated;
grant execute on function traumasim_private.book_car(jsonb, uuid), public.traumasim_book_car(jsonb, uuid) to authenticated;
grant execute on function public.traumasim_create_custom(jsonb) to authenticated;
grant execute on function public.traumasim_trainer(text, uuid, text, text) to authenticated;

create or replace function traumasim_private.request_trainer_access(p_email text)
returns void language plpgsql security definer set search_path = '' as $$
declare
 address text := lower(btrim(p_email));
begin
 if address is null or length(address) > 254 or address !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9-]+([.][a-z0-9-]+)+$' then
   raise exception using errcode = '22023', message = 'Gib eine gültige E-Mail-Adresse ein.';
 end if;
 if not exists (
   select 1 from auth.users u join traumasim_private.trainers t on t.email = lower(u.email)
   where t.email = address and u.email_confirmed_at is not null
 ) then
   insert into traumasim_private.trainer_access_requests (email) values (address)
   on conflict (email) do update set requested_at = now()
   where trainer_access_requests.completed_at is null
     and trainer_access_requests.requested_at < now() - interval '30 days';
 end if;
end;
$$;

create or replace function traumasim_private.manage_trainer_access(p_action text, p_email text, p_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 owner_id uuid := traumasim_private.require_trainer();
begin
 if not exists (select 1 from auth.users where id = owner_id and lower(email) = 'phillip.ritter@gmail.com') then
   raise exception using errcode = '42501', message = 'Die Kontofreigabe ist dem Projektinhaber vorbehalten.';
 end if;
 if p_action = 'list' then
   return coalesce((select jsonb_agg(jsonb_build_object('email', r.email,
     'expires_at', r.expires_at) order by r.requested_at desc)
     from (select email, expires_at, requested_at from traumasim_private.trainer_access_requests
       where completed_at is null and requested_at >= now() - interval '30 days'
       order by requested_at desc limit 100) r), '[]'::jsonb);
 end if;
 if p_action = 'approve' then
   if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' then
     raise exception using errcode = '22023', message = 'Die Einladung konnte nicht erstellt werden.';
   end if;
   update traumasim_private.trainer_access_requests
   set invite_hash = p_hash, expires_at = now() + interval '72 hours', activation_id = null, activation_until = null
   where email = p_email and completed_at is null and (activation_until is null or activation_until < now())
     and not exists (
       select 1 from auth.users u join traumasim_private.trainers t on t.email = lower(u.email)
       where t.email = p_email and u.email_confirmed_at is not null
     );
 elsif p_action = 'dismiss' then
   delete from traumasim_private.trainer_access_requests where email = p_email
     and completed_at is null and (activation_until is null or activation_until < now());
 else
   raise exception using errcode = '22023', message = 'Unbekannte Aktion.';
 end if;
 if not found then
   raise exception using errcode = '22023', message = 'Diese Anfrage ist gerade in Bearbeitung oder bereits erledigt.';
 end if;
 return 'true'::jsonb;
end;
$$;

-- Only the activation function's server credential can claim and complete an invitation.
create or replace function traumasim_private.activate_trainer_access(
 p_action text, p_hash text, p_activation uuid, p_user uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 address text;
 existing_user uuid;
begin
 if p_activation is null then return null; end if;
 if p_action = 'claim' then
   update traumasim_private.trainer_access_requests r
   set activation_id = p_activation, activation_until = now() + interval '2 minutes'
   where r.invite_hash = p_hash and r.expires_at > now() and r.completed_at is null
     and (r.activation_until is null or r.activation_until < now())
     and not exists (
       select 1 from auth.users u join traumasim_private.trainers t on t.email = lower(u.email)
       where t.email = r.email and u.email_confirmed_at is not null
     )
   returning r.email into address;
   if not found then return null; end if;
   select id into existing_user from auth.users where lower(email) = address and not is_sso_user;
   return jsonb_build_object('email', address, 'user_id', existing_user);
 elsif p_action = 'finish' then
   update traumasim_private.trainer_access_requests r
   set completed_at = clock_timestamp(), activated_user_id = p_user,
       invite_hash = null, expires_at = null, activation_id = null, activation_until = null
   where r.invite_hash = p_hash and r.activation_id = p_activation and r.activation_until > now()
     and exists (select 1 from auth.users u where u.id = p_user
       and lower(u.email) = r.email and u.email_confirmed_at is not null)
   returning r.email into address;
   if not found then return null; end if;
   insert into traumasim_private.trainers (email) values (address) on conflict do nothing;
   return jsonb_build_object('email', address);
 elsif p_action = 'release' then
   update traumasim_private.trainer_access_requests
   set activation_id = null, activation_until = null
   where invite_hash = p_hash and activation_id = p_activation;
 end if;
 return null;
end;
$$;

create or replace function public.traumasim_request_trainer_access(p_email text)
returns void language sql security invoker set search_path = '' as $$
 select traumasim_private.request_trainer_access(p_email);
$$;
create or replace function public.traumasim_manage_trainer_access(p_action text, p_email text default null, p_hash text default null)
returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.manage_trainer_access(p_action, p_email, p_hash);
$$;
create or replace function public.traumasim_activate_trainer_access(p_action text, p_hash text, p_activation uuid, p_user uuid default null)
returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.activate_trainer_access(p_action, p_hash, p_activation, p_user);
$$;

revoke all on function public.traumasim_request_trainer_access(text),
 traumasim_private.request_trainer_access(text), public.traumasim_manage_trainer_access(text, text, text),
 traumasim_private.manage_trainer_access(text, text, text),
 public.traumasim_activate_trainer_access(text, text, uuid, uuid),
 traumasim_private.activate_trainer_access(text, text, uuid, uuid) from public, anon, authenticated;
grant usage on schema traumasim_private to service_role;
grant execute on function public.traumasim_request_trainer_access(text), traumasim_private.request_trainer_access(text) to anon, authenticated;
grant execute on function public.traumasim_manage_trainer_access(text, text, text),
 traumasim_private.manage_trainer_access(text, text, text) to authenticated;
grant execute on function public.traumasim_activate_trainer_access(text, text, uuid, uuid),
 traumasim_private.activate_trainer_access(text, text, uuid, uuid) to service_role;

revoke all on function traumasim_private.reset_patient_runs(uuid,text,timestamptz,timestamptz),
 traumasim_private.reset_due_exercise(uuid,timestamptz), traumasim_private.reset_due_exercises()
 from public, anon, authenticated;

-- Supabase cron runs in UTC. The per-exercise Berlin date handles DST and missed minutes.
create extension if not exists pg_cron;
select cron.schedule('traumasim-midnight-reset', '* * * * *', 'select traumasim_private.reset_due_exercises()');


-- A matrix change edits only standalone, canonical target lines belonging to one
-- recipient. The existing orders remain the single source for the sheet and its archive.
create or replace function traumasim_private.patch_recon_targets(
 p_sheet jsonb, p_recipient text, p_expected jsonb, p_desired jsonb
) returns jsonb language plpgsql volatile set search_path = '' as $$
declare
 label_pattern constant text := '(Umfeld|Beispiel-Pkw|(?:PKW|Lkw|Einklemmung) [0-9]{2,}|Bus · (?:5|10) Personen)';
 -- Same whitespace as String.prototype.trim() on the observation page.
 whitespace constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
 expected_targets text[];
 desired_targets text[];
 current_targets text[] := '{}';
 orders jsonb := p_sheet->'orders';
 order_ids jsonb := p_sheet->'order_ids';
 item record;
 lines text[];
 separators text[];
 kept text;
 have_kept_line boolean;
 changed boolean;
 label text;
 row_no integer;
 new_id text;
begin
 if p_recipient is null or p_recipient not in ('Melder','HLF 1','Drehleiter','HLF 2','GWR-2')
    or jsonb_typeof(p_expected) is distinct from 'array' or jsonb_typeof(p_desired) is distinct from 'array' then
   raise exception using errcode='22023', message='Ungültige Erkundungszuordnung.';
 end if;
 if exists (
   select from jsonb_array_elements(p_expected || p_desired) as labels(value)
   where jsonb_typeof(value)<>'string' or (value #>> '{}') !~ ('^'||label_pattern||'$')
      or (value #>> '{}') ~ '^(?:PKW|Lkw|Einklemmung) 0+$'
 ) then raise exception using errcode='22023', message='Ungültiges Erkundungsziel.'; end if;
 if p_recipient='GWR-2' and p_sheet->'include_gwr2' is distinct from 'true'::jsonb then
   raise exception using errcode='40001', message='Der GWR-2 ist nicht ausgewählt. Bitte den Bogen aktualisieren.';
 end if;
 expected_targets := array(select jsonb_array_elements_text(p_expected));
 desired_targets := array(select jsonb_array_elements_text(p_desired));

 for item in select key,value from jsonb_each(orders) where value->>'recipient'=p_recipient loop
   lines := regexp_split_to_array(item.value->>'task', E'\\r\\n|\\r|\\n');
   separators := array(select m[1] from regexp_matches(item.value->>'task', E'(\\r\\n|\\r|\\n)', 'g') m);
   kept := '';
   have_kept_line := false;
   changed := false;
   for row_no in 1..cardinality(lines) loop
     label := substring(btrim(lines[row_no],whitespace) from ('^'||label_pattern||' erkunden$'));
     if label is not null and label !~ '^(?:PKW|Lkw|Einklemmung) 0+$' then
       current_targets := array_append(current_targets,label);
       if not (label=any(desired_targets)) then
         changed := true;
         continue;
       end if;
     end if;
     if have_kept_line then kept := kept || separators[row_no-1]; end if;
     kept := kept || lines[row_no];
     have_kept_line := true;
   end loop;
   if changed then
     if btrim(kept,whitespace)='' then
       orders := orders - item.key;
       order_ids := order_ids - item.key;
     else
       orders := jsonb_set(orders,array[item.key,'task'],to_jsonb(kept));
     end if;
   end if;
 end loop;

 -- Even the same desired set must not silently acknowledge a stale matrix edit.
 if not (current_targets @> expected_targets and expected_targets @> current_targets) then
   raise exception using errcode='40001', message='Die Erkundungsziele wurden inzwischen geändert. Bitte den aktuellen Stand prüfen.';
 end if;
 foreach label in array desired_targets loop
   if not (label=any(current_targets)) then
     if length(label || ' erkunden')>600 then
       raise exception using errcode='22023', message='Ein Erkundungsauftrag darf bis zu 600 Zeichen enthalten.';
     end if;
     new_id := gen_random_uuid()::text;
     orders := jsonb_set(orders,array[new_id],jsonb_build_object('recipient',p_recipient,'task',label||' erkunden'));
     order_ids := order_ids || jsonb_build_array(new_id);
     current_targets := array_append(current_targets,label);
   end if;
 end loop;
 return p_sheet || jsonb_build_object('orders',orders,'order_ids',order_ids);
end;
$$;
revoke all on function traumasim_private.patch_recon_targets(jsonb,text,jsonb,jsonb) from public, anon, authenticated;

create or replace function traumasim_private.observation(p_session uuid, p_change jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 owner_id uuid := traumasim_private.require_trainer();
 editable boolean;
 sheet jsonb;
 field_path text[];
 target jsonb;
 previous jsonb;
 slot text;
 section_data jsonb;
 counter_measure text;
 invalid text := 'Ungültige Änderung am Beobachtungsbogen.';
 recipient text;
 task text;
 session_row public.traumasim_sessions%rowtype;
 old_sheet jsonb;
 undo_state jsonb;
 change_entry jsonb;
 event_time jsonb;
 saved_at timestamptz;
 observed_at timestamptz;
 run_start timestamptz;
begin
 select s.* into session_row from public.traumasim_sessions s
 where s.id=p_session and (s.trainer_id=owner_id or traumasim_private.team_duty(s.id,owner_id)='observer') for update;
 if not found then raise exception using errcode='42501',message='Beobachtungsbogen nicht verfügbar.'; end if;
 if traumasim_private.reset_due_exercise(p_session,clock_timestamp()) then
   select * into session_row from public.traumasim_sessions where id=p_session;
 end if;
 editable := session_row.inactive_at is null and session_row.expires_at>clock_timestamp();
 if session_row.trainer_id is distinct from owner_id and
    (not editable or traumasim_private.team_duty(p_session,owner_id) is distinct from 'observer') then
   raise exception using errcode='42501',message='Beobachtungsbogen nicht verfügbar.';
 end if;
 select o.sheet,o.undo into sheet,undo_state from traumasim_private.exercise_observation_sheets o where o.session_id=p_session;
 if not found then
   sheet := traumasim_private.empty_observation_sheet();
 else
   -- Upgrade legacy booleans in the response even for immutable archives.
   -- Persist the normalized shape only when an actual edit is saved.
   foreach slot in array array['1','2','3'] loop
     section_data := sheet #> array['sections',slot];
     if not (section_data ?& array['medical_count','technical_count'])
        or not ((section_data->'measures') ?& array['binding','support']) then
       section_data := jsonb_build_object(
         'medical_count',case when section_data #> '{measures,medical}'='true'::jsonb then 1 else 0 end,
         'technical_count',case when section_data #> '{measures,technical}'='true'::jsonb then 1 else 0 end
       ) || section_data;
       section_data := jsonb_set(section_data,'{measures}',
         '{"binding":false,"support":false}'::jsonb || (section_data->'measures'));
       sheet := jsonb_set(sheet,array['sections',slot],section_data);
     end if;
   end loop;
 end if;

 if p_change is not null then
   if not editable then
     raise exception using errcode='55000', message='Die Übung ist abgeschlossen. Der Beobachtungsbogen ist schreibgeschützt.';
   end if;
   if coalesce(p_change->>'run_no','1') <> session_row.run_no::text then
     raise exception using errcode='40001',message='Durchlauf gewechselt. Bitte neu laden.';
   end if;
   -- Keep 'at' server-owned for legacy reports. Device time is presentation
   -- metadata only and never determines run membership, ordering of writes or undo.
   saved_at := clock_timestamp();
   event_time := jsonb_build_object('at',saved_at);
   if jsonb_typeof(p_change)='object' then
     if p_change ? 'queued' then
       if jsonb_typeof(p_change->'queued') <> 'boolean' or not (p_change ? 'observed_at') then
         raise exception using errcode='22023', message=invalid;
       end if;
       event_time := event_time || jsonb_build_object('queued',p_change->'queued');
     end if;
     if p_change ? 'observed_at' then
       if jsonb_typeof(p_change->'observed_at') <> 'string' or
          (p_change->>'observed_at') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?Z$' then
         raise exception using errcode='22023', message=invalid;
       end if;
       begin
         observed_at := (p_change->>'observed_at')::timestamptz;
       exception when datetime_field_overflow or invalid_datetime_format then
         raise exception using errcode='22023', message=invalid;
       end;
       select ended_at into run_start from traumasim_private.exercise_runs
         where session_id=p_session and run_no=session_row.run_no-1;
       if observed_at < coalesce(run_start,session_row.created_at)
          or observed_at > saved_at + interval '5 seconds' then
         event_time := event_time || jsonb_build_object('clock_fallback',true);
       else
         event_time := event_time || jsonb_build_object('observed_at',least(observed_at,saved_at));
       end if;
     end if;
     p_change := p_change-'run_no'-'observed_at'-'queued';
   end if;
   old_sheet := sheet;
   if p_change ? 'undo' then
     if undo_state is null or p_change is distinct from jsonb_build_object('undo',undo_state->'id') then
       raise exception using errcode='40001',message='Die letzte Änderung hat sich inzwischen geändert.';
     end if;
     sheet := undo_state->'sheet';
     change_entry := event_time || jsonb_build_object('path',undo_state->'path',
       'previous',undo_state->'value','value',undo_state->'previous','undone',true);
     insert into traumasim_private.exercise_events(session_id,run_no,entry) values(p_session,session_row.run_no,change_entry);
     update traumasim_private.exercise_observation_sheets o set sheet=undo_state->'sheet',undo=null where o.session_id=p_session;
     undo_state := null;
   else
   if jsonb_typeof(p_change) <> 'object' or not (p_change ?& array['path','expected','value'])
      or p_change - 'path' - 'expected' - 'value' <> '{}'::jsonb
      or jsonb_typeof(p_change->'path') is distinct from 'array' then
     raise exception using errcode='22023', message=invalid;
   end if;
   if jsonb_array_length(p_change->'path') not between 1 and 4 or exists (
     select 1 from jsonb_array_elements(p_change->'path') e where jsonb_typeof(e) <> 'string'
   ) then raise exception using errcode='22023', message=invalid; end if;
   select array_agg(v order by n) into field_path
   from jsonb_array_elements_text(p_change->'path') with ordinality as fields(v,n);
   target := p_change->'value';
   if cardinality(field_path)=3 and field_path[1]='sections' and field_path[2] in ('1','2','3') then
     counter_measure := case field_path[3] when 'medical_count' then 'medical' when 'technical_count' then 'technical' end;
   end if;

   -- The whitelist keeps addressing and validation on the server. Hidden section
   -- slots and the optional vehicle retain their entries when the layout changes.
   case
   when field_path[1]='recon_targets' and cardinality(field_path)=2 then
     target := traumasim_private.patch_recon_targets(sheet,field_path[2],p_change->'expected',target);
   when field_path[1]='leadership' and cardinality(field_path)=2 then
     if field_path[2] ~ '^(leader|location|patients|hazard_(rolling|sliding|fire|stabilization|traffic|other))_[123]$' and right(field_path[2],1) > (sheet->>'section_count') then
       raise exception using errcode='40001',message='Einsatzabschnitt ausgeblendet.';
     end if;
     if not (case
       when field_path[2] ~ '^(recon|danger|decision|orders|organization|communication|requests|control|conduct|arrival_report|initial_report|qualified_report|followup_report|final_report)$'
         then target='null'::jsonb or target in ('"observed"','"partial"','"missed"','"unknown"')
       when field_path[2] ~ '^(rtw|nef|hlf|gwr2|command|police|other|patients_[123])$'
         then target='null'::jsonb or (jsonb_typeof(target)='number' and target::text ~ '^[0-9]{1,3}$')
       when field_path[2] ~ '^hazard_(rolling|sliding|fire|stabilization|traffic)_[123]$'
         then target='null'::jsonb or target='true'::jsonb
       when field_path[2] ~ '^(leader_[123]|location_[123]|hazard_other_[123]|other_label)$'
         then target='null'::jsonb or (jsonb_typeof(target)='string' and length(target#>>'{}')<=100)
       when field_path[2] ~ '^(strengths|improvements|alternatives|goal_[123])$'
         then target='null'::jsonb or (jsonb_typeof(target)='string' and length(target#>>'{}')<=600)
       else false end) then raise exception using errcode='22023',message=invalid; end if;
     if not sheet ? 'leadership' then sheet := sheet || '{"leadership":{}}'::jsonb; end if;
   when counter_measure is not null then
     if jsonb_typeof(target)<>'number' or jsonb_typeof(p_change->'expected')<>'number' then
       raise exception using errcode='22023', message='Bitte eine ganze Anzahl ab null angeben.';
     end if;
     -- Keep every supported count exactly representable in the browser.
     if exists (select from (values (target::numeric),((p_change->'expected')::numeric)) as input(n)
                where n<0 or n<>trunc(n) or n>9007199254740991) then
       raise exception using errcode='22023', message='Die Anzahl muss eine nichtnegative, exakt darstellbare ganze Zahl sein.';
     end if;
     target := to_jsonb(target::bigint);
   when field_path=array['section_count'] then
     if target not in ('1'::jsonb,'2'::jsonb,'3'::jsonb) then
       raise exception using errcode='22023', message=invalid;
     end if;
   when field_path=array['include_gwr2'] then
     if jsonb_typeof(target) <> 'boolean' then raise exception using errcode='22023', message=invalid; end if;
   when field_path[1]='vehicles' and cardinality(field_path)=2
        and field_path[2] in ('hlf1','dlk','hlf2','gwr2') then
     if target not in ('null'::jsonb,'1'::jsonb,'2'::jsonb,'3'::jsonb) then
       raise exception using errcode='22023', message=invalid;
     end if;
   when field_path[1]='sections' and field_path[2] in ('1','2','3') and field_path[3]='name'
        and cardinality(field_path)=3 then
     if jsonb_typeof(target)<>'string' or length(target #>> '{}')>100 then
       raise exception using errcode='22023', message='Der Abschnittsname darf bis zu 100 Zeichen enthalten.';
     end if;
     target := to_jsonb(btrim(target #>> '{}', E' \t\r\n'));
   when field_path[1]='sections' and field_path[2] in ('1','2','3') and field_path[3]='measures'
        and cardinality(field_path)=4 and field_path[4] in
        ('medical','rolling','sliding','fire','stabilization','binding','support','traffic','technical','pneumatic','hydraulic') then
     if jsonb_typeof(target)<>'boolean' then raise exception using errcode='22023', message=invalid; end if;
   when field_path[1]='orders' and cardinality(field_path)=2 and
        field_path[2] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
     if target <> 'null'::jsonb then
       if jsonb_typeof(target)<>'object' or jsonb_typeof(target->'recipient') is distinct from 'string'
          or jsonb_typeof(target->'task') is distinct from 'string'
          or target - 'recipient' - 'task' <> '{}'::jsonb then
         raise exception using errcode='22023', message=invalid;
       end if;
       recipient := btrim(target->>'recipient', E' \t\r\n');
       task := btrim(target->>'task', E' \t\r\n');
       if length(recipient) not between 1 and 120 or length(task) not between 1 and 600 then
         raise exception using errcode='22023', message='Empfänger (1–120 Zeichen) und Erkundungsauftrag (1–600 Zeichen) angeben.';
       end if;
       target := jsonb_build_object('recipient',recipient,'task',task);
     end if;
   else raise exception using errcode='22023', message=invalid;
   end case;

   if field_path[1]='recon_targets' then
     -- The per-recipient target-set comparison already ran under the session lock.
     previous := sheet;
   else
     previous := coalesce(sheet #> field_path,'null'::jsonb);
     -- Equal targets do not make competing increments idempotent: the second
     -- observer must see the conflict, including when both attempted 0 -> 1.
     if previous is distinct from p_change->'expected' and (counter_measure is not null or field_path[1]='leadership' or target is distinct from previous) then
       raise exception using errcode='40001', message='Dieser Eintrag wurde inzwischen geändert. Bitte den aktuellen Stand prüfen.';
     end if;
   end if;
   if target is distinct from previous then
     if (case when field_path[1]='sections' then field_path[2]::integer > (sheet->>'section_count')::integer else false end)
        or (field_path[1]='vehicles' and
          ((field_path[2]='gwr2' and sheet->'include_gwr2'='false'::jsonb)
           or (target<>'null'::jsonb and target > (sheet->'section_count')))) then
       raise exception using errcode='40001', message='Die Fahrzeug- oder Abschnittsauswahl hat sich geändert. Bitte den aktuellen Stand prüfen.';
     end if;
     if field_path[1]='sections' and field_path[4] in ('pneumatic','hydraulic') and target='true'::jsonb
        and (sheet #>> array['sections',field_path[2],'technical_count'])::bigint = 0 then
       raise exception using errcode='40001', message='Die technische Rettung ist für diesen Abschnitt nicht ausgewählt.';
     end if;
     if field_path[1]='recon_targets' then
       sheet := target;
     elsif field_path[1]='orders' and target='null'::jsonb then
       sheet := jsonb_set(sheet #- field_path,'{order_ids}',(sheet->'order_ids')-field_path[2]);
     else
       sheet := jsonb_set(sheet,field_path,target);
       if counter_measure is not null then
         sheet := jsonb_set(sheet,array['sections',field_path[2],'measures',counter_measure],to_jsonb(target::numeric>0));
       elsif field_path[1]='sections' and field_path[3]='measures' and field_path[4] in ('medical','technical') then
         -- Old clients still send a checkbox. A repeated true keeps a higher
         -- count via the unchanged-value path; explicitly clearing it resets to zero.
         sheet := jsonb_set(sheet,array['sections',field_path[2],field_path[4]||'_count'],
           case when target='true'::jsonb then '1'::jsonb else '0'::jsonb end);
       end if;
       if field_path[1]='orders' and previous='null'::jsonb then
         sheet := jsonb_set(sheet,'{order_ids}',(sheet->'order_ids')||jsonb_build_array(field_path[2]));
       end if;
     end if;
     change_entry := event_time || jsonb_build_object('path',field_path,
       'value',case when field_path[1]='recon_targets' then p_change->'value' else target end,
       'previous',case when field_path[1]='recon_targets' then p_change->'expected' else previous end);
     insert into traumasim_private.exercise_events(session_id,run_no,entry) values(p_session,session_row.run_no,change_entry);
     undo_state := change_entry || jsonb_build_object('id',gen_random_uuid(),'sheet',old_sheet);
     insert into traumasim_private.exercise_observation_sheets as o(session_id,sheet,undo)
     values(p_session,sheet,undo_state) on conflict(session_id) do update set sheet=excluded.sheet,undo=excluded.undo;
   end if;
   end if;
 end if;
 return sheet || jsonb_build_object('session_id',p_session,'editable',editable,'run_no',session_row.run_no,'undo_id',undo_state->'id');
end;
$$;

create or replace function public.traumasim_observation(p_session uuid, p_change jsonb default null)
returns jsonb language sql security invoker set search_path = '' as $$
 select traumasim_private.observation(p_session,p_change);
$$;
revoke all on function traumasim_private.empty_observation_sheet(),
 traumasim_private.observation(uuid,jsonb), public.traumasim_observation(uuid,jsonb) from public, anon, authenticated;
grant execute on function traumasim_private.observation(uuid,jsonb),
 public.traumasim_observation(uuid,jsonb) to authenticated;

create or replace function traumasim_private.run_report(p_session uuid,p_run integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 uid uuid := traumasim_private.require_trainer();
 s public.traumasim_sessions%rowtype;
 payload jsonb;
 n integer;
begin
 select * into s from public.traumasim_sessions where id=p_session and trainer_id=uid for update;
 if not found then raise exception using errcode='42501',message='Bericht nicht verfügbar.'; end if;
 if traumasim_private.reset_due_exercise(s.id,clock_timestamp()) then
   select * into s from public.traumasim_sessions where id=p_session;
 end if;
 n := coalesce(p_run,s.run_no);
 if n=s.run_no then
   payload := jsonb_build_object('report',traumasim_private.exercise_report(s,clock_timestamp()),
     'sheet',traumasim_private.observation(s.id,null),'reason','current');
 else
   select jsonb_build_object('report',r.report,'sheet',r.sheet,'reason',r.reason) into payload
   from traumasim_private.exercise_runs r where r.session_id=s.id and r.run_no=n;
   if not found then raise exception using errcode='22023',message='Durchlauf nicht verfügbar.'; end if;
 end if;
 return payload || jsonb_build_object('run_no',n,'current',s.run_no,
   'runs',coalesce((select jsonb_agg(jsonb_build_object('number',r.run_no,'ended_at',r.ended_at,'reason',r.reason)
     order by r.run_no desc) from traumasim_private.exercise_runs r where r.session_id=s.id),'[]'::jsonb),
   'events',coalesce((select jsonb_agg(e.entry order by e.seq) from traumasim_private.exercise_events e
     where e.session_id=s.id and e.run_no=n),'[]'::jsonb));
end;
$$;
create or replace function public.traumasim_run_report(p_session uuid,p_run integer default null)
returns jsonb language sql security invoker set search_path='' as $$
 select traumasim_private.run_report(p_session,p_run);
$$;
revoke all on function traumasim_private.team_duty(uuid,uuid),
 traumasim_private.finish_run(public.traumasim_sessions,timestamptz,text),
 traumasim_private.run_report(uuid,integer), public.traumasim_run_report(uuid,integer) from public, anon, authenticated;
grant execute on function traumasim_private.run_report(uuid,integer), public.traumasim_run_report(uuid,integer) to authenticated;

-- Shared by the owner and the explicitly assigned patient instructor.
create or replace function traumasim_private.steer(exercise public.traumasim_sessions, p_patient text,
 category_request jsonb, snapshot_time timestamptz)
returns void language plpgsql set search_path='' as $$
declare
 target_category text;
 previous text;
begin
 select coalesce(traumasim_private.manual_category_at(p.state,null),'automatic') into previous
 from public.traumasim_patients p where p.session_id=exercise.id and p.patient_key=p_patient;
 target_category := category_request->>'category';
 if target_category is null or target_category not in ('red','yellow','green','unaffected','affected','black','automatic')
    or jsonb_typeof(category_request->'revision') is distinct from 'number'
    or jsonb_typeof(category_request->'version') is distinct from 'number' then
   raise exception using errcode = '22023', message = 'Ungültiger Zustandswechsel.';
 end if;
 update public.traumasim_patients p
 set state = case when coalesce(traumasim_private.manual_category_at(p.state,null),'automatic') = target_category then p.state
   else jsonb_set(p.state,'{category_changes}',coalesce(p.state->'category_changes','[]'::jsonb)
     || jsonb_build_array(jsonb_build_object('category',target_category,'at',
       traumasim_private.elapsed(p.started_at,p.paused_at,p.accumulated_pause_seconds,snapshot_time)))) end,
   updated_at = snapshot_time
 where p.session_id = exercise.id and p.patient_key = p_patient
   and p.revision = (category_request->>'revision')::numeric
   and coalesce(jsonb_array_length(p.state->'category_changes'),0) = (category_request->>'version')::numeric;
 if not found then
   raise exception using errcode = '40001', message = 'Der Patientenstand hat sich geändert. Prüfe den aktuellen Zustand.';
 end if;
 if previous is distinct from target_category then
   insert into traumasim_private.exercise_events(session_id,run_no,entry)
   values(exercise.id,exercise.run_no,jsonb_build_object('at',snapshot_time,'path',array['patient',p_patient],
    'value',case when category_request->>'reason' in
      ('Reaktion auf Erstversorgung','Reaktion auf Rettung','Verzögerte Versorgung','Lageänderung')
      then (category_request->>'reason') || ' · ' else '' end ||
     case target_category when 'red' then 'SK I · Rot' when 'yellow' then 'SK II · Gelb'
     when 'green' then 'SK III · Grün' when 'unaffected' then 'Nicht betroffen' when 'affected' then 'Betroffene' when 'black' then 'SK Schwarz'
     else 'Automatischen Verlauf wieder aufgenommen' end));
 end if;
end;
$$;
revoke all on function traumasim_private.steer(public.traumasim_sessions,text,jsonb,timestamptz) from public, anon, authenticated;

create or replace function traumasim_private.team(p_action text,p_session uuid,p_email text,p_duty text,p_patient text,p_request jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 uid uuid := traumasim_private.require_trainer();
 s public.traumasim_sessions%rowtype;
 duty_name text;
 recipient uuid;
 address text := lower(btrim(p_email));
 data jsonb;
 targets jsonb;
begin
 if p_action='inbox' then
   return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'title',x.title,'role',t.duty) order by x.created_at desc)
     from traumasim_private.exercise_team t join public.traumasim_sessions x on x.id=t.session_id
     join auth.users u on u.id=t.member_id and lower(u.email)=t.email
     where t.member_id=uid and x.inactive_at is null and x.expires_at>clock_timestamp()
       and x.last_reset_day >= (clock_timestamp() at time zone 'Europe/Berlin')::date),'[]'::jsonb);
 end if;
 select * into s from public.traumasim_sessions x where x.id=p_session and x.inactive_at is null
   and (x.trainer_id=uid or traumasim_private.team_duty(x.id,uid) is not null) for update;
 if not found or s.expires_at<=clock_timestamp() then
   raise exception using errcode='42501',message='Live-Zugriff nicht verfügbar.'; end if;
 if traumasim_private.reset_due_exercise(s.id,clock_timestamp()) then
   select * into s from public.traumasim_sessions where id=p_session;
 end if;
 if s.trainer_id=uid and p_action in ('members','grant','revoke') then
   if p_action='grant' then
     select u.id into recipient from auth.users u join traumasim_private.trainers t on t.email=lower(u.email)
     where t.email=address and u.email_confirmed_at is not null and u.id<>uid and u.deleted_at is null
       and (u.banned_until is null or u.banned_until<=clock_timestamp());
     if not found or p_duty is null or p_duty not in ('observer','patient','guest') then
       raise exception using errcode='22023',message='Ein anderes bestätigtes Ausbilderkonto und eine Rolle auswählen.'; end if;
     delete from traumasim_private.exercise_team where session_id=s.id and (email=address or member_id=recipient);
     insert into traumasim_private.exercise_team(session_id,member_id,email,duty) values(s.id,recipient,address,p_duty);
   elsif p_action='revoke' then
     delete from traumasim_private.exercise_team where session_id=s.id and email=address;
   end if;
   return coalesce((select jsonb_agg(jsonb_build_object('email',t.email,'role',t.duty) order by t.email)
     from traumasim_private.exercise_team t where t.session_id=s.id),'[]'::jsonb);
 end if;
 duty_name := traumasim_private.team_duty(s.id,uid);
 if duty_name is null or p_action is null or p_action not in ('live','category')
   or (p_action='category' and duty_name<>'patient') then
   raise exception using errcode='42501',message='Keine Freigabe für diese Aktion.'; end if;
 if p_action='category' then perform traumasim_private.steer(s,p_patient,p_request,clock_timestamp()); end if;
 select coalesce(jsonb_agg(distinct label order by label) filter(where label is not null),'[]'::jsonb) into targets
 from (
   select case when p.patient_key ~ '^bus-(5|10)-[0-9]{2}$' then 'Bus · '||split_part(p.patient_key,'-',2)||' Personen'
     when p.scenario_model->>'car_number' is not null then
       (case p.scenario_model->>'station_kind' when 'truck' then 'Lkw ' when 'object' then 'Einklemmung ' else 'PKW ' end)
       || lpad(p.scenario_model->>'car_number',greatest(2,length(p.scenario_model->>'car_number')),'0')
     when s.case_key='vu-baum' and p.patient_key in ('fahrer','beifahrer') then 'Beispiel-Pkw' end as label
   from public.traumasim_patients p where p.session_id=s.id
 ) q;
 data := jsonb_build_object('id',s.id,'title',s.title,'role',duty_name,'run_no',s.run_no,'targets',targets,'arrived_at',s.arrived_at);
 if duty_name='observer' then return data; end if;
 data := data || traumasim_private.exercise_report(s,clock_timestamp());
 if duty_name='patient' then
   data := jsonb_set(data,'{patients}',coalesce((select jsonb_agg(a.item || jsonb_build_object(
     'manual_category',traumasim_private.manual_category_at(p.state,null),'revision',p.revision,
     'category_version',coalesce(jsonb_array_length(p.state->'category_changes'),0)) order by a.n)
     from jsonb_array_elements(data->'patients') with ordinality as a(item,n) join public.traumasim_patients p
     on p.session_id=s.id and p.patient_key=a.item->>'id'),'[]'::jsonb));
 end if;
 return data;
end;
$$;
create or replace function public.traumasim_team(p_action text,p_session uuid default null,p_email text default null,
 p_duty text default null,p_patient text default null,p_request jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$
 select traumasim_private.team(p_action,p_session,p_email,p_duty,p_patient,p_request);
$$;
revoke all on function traumasim_private.team(text,uuid,text,text,text,jsonb), public.traumasim_team(text,uuid,text,text,text,jsonb)
 from public, anon, authenticated;
grant execute on function traumasim_private.team(text,uuid,text,text,text,jsonb), public.traumasim_team(text,uuid,text,text,text,jsonb) to authenticated;

-- Administrator-only, explicit handover. Never expose through the public API.
create or replace function traumasim_private.handover(p_from uuid,p_to uuid)
returns void language plpgsql set search_path='' as $$
begin
 if p_from is null or p_to is null or p_from=p_to or not exists (
    select from auth.users u join traumasim_private.trainers t on t.email=lower(u.email)
    where u.id=p_to and u.email_confirmed_at is not null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp())) then
   raise exception using errcode='22023',message='Zielkonto prüfen.';
 end if;
 perform 1 from public.traumasim_sessions where trainer_id=p_from order by id for update;
 if exists(select from public.traumasim_sessions where trainer_id=p_from and inactive_at is null and expires_at>clock_timestamp()) then
   raise exception using errcode='55000',message='Aktive Übungen zunächst deaktivieren.';
 end if;
 -- Unique title collisions abort the whole handover instead of overwriting templates.
 update traumasim_private.exercise_templates set trainer_id=p_to where trainer_id=p_from;
 delete from traumasim_private.exercise_shares where recipient_id=p_from or session_id in
   (select id from public.traumasim_sessions where trainer_id=p_from);
 delete from traumasim_private.exercise_team where member_id=p_from or session_id in
   (select id from public.traumasim_sessions where trainer_id=p_from);
 update public.traumasim_sessions set trainer_id=p_to where trainer_id=p_from;
end;
$$;
revoke all on function traumasim_private.handover(uuid,uuid) from public, anon, authenticated;
notify pgrst, 'reload schema';
commit;
