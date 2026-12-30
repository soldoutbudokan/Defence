// Real sentences from published French articles, word for word, one word of each
// taken out. All come from Global Voices en Français, whose articles are under the
// Creative Commons Attribution 3.0 licence; the author, title and link are shown
// with every sentence. Only the apostrophe style is changed. The translations, the
// notes and the wrong options are ours.
//
// p(level, source, sentence with the missing word in [brackets], wrong options, translation, note)

const GV = 'https://fr.globalvoices.org/';
export const SOURCES = {
  gabon: { title: 'Gabon : le retour des réseaux sociaux a un prix', by: 'Jean Sovon', url: GV + '2026/11/05/304288/' },
  riz: { title: 'Les riziculteurs camerounais entre ambition nationale et réalités du terrain', by: 'Jean Sovon', url: GV + '2026/03/18/300924/' },
  courant: { title: "Quand le manque d'électricité et d'internet freine l'adoption de l'IA en Afrique subsaharienne", by: 'Jean Sovon', url: GV + '2026/04/20/301284/' },
  vote: { title: "Voter tôt mais gouverner bien plus tard, la jeunesse ouest-africaine aux portes du pouvoir", by: 'Jean Sovon', url: GV + '2026/10/24/304205/' },
  medias: { title: "Anthropic a révélé une opération d'IA dont les journalistes de la RDC n'avaient jamais eu connaissance", by: 'Jean Sovon', url: GV + '2026/10/19/304184/' },
  chine: { title: 'Coopération sino-africaine : les capitaux circulent, les personnes attendent', by: 'Jean Sovon', url: GV + '2026/12/02/304438/' },
  lionnes: { title: 'Cameroun: les Lionnes indomptables brisent enfin le plafond de verre de la CAN féminine', by: 'Jean Sovon', url: GV + '2026/09/04/303410/' },
  mots: { title: 'Les mots ont la parole: Épisode #21', by: 'Jean Sovon, Amadou Lamine Badji, Liam Anderson', url: GV + '2025/02/03/293040/' },
};

const counters = {};
function p(level, src, marked, wrong, en, focus) {
  counters[src] = (counters[src] || 0) + 1;
  const [, before, gap, after] = marked.match(/^(.*)\[(.+)\](.*)$/);
  return { id: `p-${src}-${counters[src]}`, level, src, fr: before + gap + after, before, gap, after, wrong: wrong.split(' / '), en, focus };
}

// APPEND within each source so ids stay stable.
export const PRESS = [
  p('A2', 'gabon', "Mais cette réouverture [a] un prix.", "avons / as / ont", "But this reopening comes at a price.", "avoir un prix: to come at a cost; a (has) and à (to, at) sound the same"),
  p('B1', 'gabon', "Après plus de huit mois de suspension, les réseaux sociaux sont de [nouveau] accessibles au Gabon.", "nouvelle / nouveaux / neuf", "After more than eight months of suspension, social media is accessible again in Gabon.", "de nouveau = again; it never changes form"),
  p('B1', 'gabon', "La réouverture s'appuie [sur] un nouveau cadre légal.", "de / à / en", "The reopening rests on a new legal framework.", "s'appuyer sur: to rest on, rely on"),
  p('B2', 'gabon', "Mais l'accès ne garantit pas à lui [seul] la liberté.", "seule / seulement / seuls", "But access alone does not guarantee freedom.", "à lui seul = by itself; agrees with l'accès, masculine"),
  p('B2', 'gabon', "Les restrictions ne prennent pas nécessairement [fin] quand les plateformes redeviennent accessibles.", "finir / finale / fini", "The restrictions do not necessarily end when the platforms become accessible again.", "prendre fin: to come to an end"),
  p('B2', 'gabon', "Coopérer avec les plateformes n'est pas problématique en [soi].", "lui / se / soit", "Cooperating with the platforms is not a problem in itself.", "en soi = in itself"),
  p('B2', 'gabon', "La frontière entre contenu nuisible et expression politique légitime n'est pas toujours [nette].", "net / nettes / nettement", "The line between harmful content and legitimate political expression is not always clear.", "agrees with la frontière"),
  p('B1', 'gabon', "Le cas gabonais montre [comment] un contrôle autoritaire de l'espace numérique peut évoluer.", "comme / combien / lequel", "The Gabonese case shows how authoritarian control of the digital space can evolve.", "comment = how, in an indirect question; comme = like, as"),
  p('A2', 'riz', "La main-d'œuvre est un [autre] casse-tête.", "autres / autour / autrement", "Labour is another headache.", "un autre = another; un casse-tête = a headache, a puzzle"),
  p('B1', 'riz', "Ce dynamisme familial autour du riz illustre une transformation plus [profonde].", "profond / profondes / profondément", "This family energy around rice illustrates a deeper transformation.", "agrees with une transformation"),
  p('B2', 'riz', "Si cette initiative est à [saluer], l'accompagnement reste partiel.", "salué / saluée / salue", "While this initiative is to be commended, the support remains partial.", "être à + infinitive: something that should be done"),
  p('B2', 'riz', "Mais derrière cet enthousiasme, les trois agriculteurs décrivent un environnement de production [semé] d'embûches.", "semer / semée / semant", "But behind this enthusiasm, the three farmers describe a production environment riddled with pitfalls.", "semé d'embûches: full of pitfalls; agrees with un environnement"),
  p('A2', 'courant', "Ces deux éléments sont intimement [liés].", "lier / liées / lié", "These two elements are closely linked.", "agrees with ces deux éléments, masculine plural"),
  p('B2', 'courant', "Ce [qui] manque, c'est une volonté politique et économique à la hauteur des enjeux.", "que / quoi / dont", "What is missing is political and economic will equal to the stakes.", "ce qui = what, as the subject of the verb"),
  p('B2', 'courant', "Autant de prérequis qui font [défaut] dans de nombreuses régions.", "faute / absence / manque", "These are all prerequisites that are lacking in many regions.", "faire défaut: to be lacking"),
  p('B1', 'courant', "Mais [toutes] ces promesses supposent un accès fiable à internet dans les établissements scolaires.", "tous / tout / toute", "But all these promises assume reliable internet access in schools.", "agrees with ces promesses, feminine plural"),
  p('B2', 'courant', "L'Afrique, de son [côté], peine à suivre le rythme ou à adopter cette révolution.", "part / point / compte", "Africa, for its part, is struggling to keep pace or to adopt this revolution.", "de son côté = for its part; with part it would be de sa part, which means \"on its behalf\""),
  p('A2', 'vote', "À 18 ans, un jeune en Afrique de l'Ouest [choisit] son président.", "choisir / choisi / choisissent", "At 18, a young person in West Africa chooses their president.", "choisir: il choisit"),
  p('A2', 'vote', "À 25 ans, parfois, il [peut] siéger au Parlement.", "peux / peuvent / pouvoir", "At 25, sometimes, they can sit in Parliament.", "pouvoir: je peux, il peut, ils peuvent"),
  p('A2', 'vote', "Le cas le [plus] récent vient d'Accra.", "mieux / très / beaucoup", "The most recent case comes from Accra.", "le plus + adjective: the most"),
  p('B1', 'vote', "Le cas togolais exige une lecture [attentive].", "attentif / attentives / attention", "The Togolese case calls for a careful reading.", "attentif, attentive: agrees with une lecture"),
  p('B1', 'vote', "On vote à 18 ans, mais l'accès à la présidence [se] négocie à des âges très différents.", "ce / ses / c'est", "People vote at 18, but access to the presidency is negotiated at very different ages.", "se négocier: French uses a reflexive where English uses the passive"),
  p('B1', 'medias', "Mais cela exige du temps et des outils [que] beaucoup de rédactions n'ont pas.", "qui / dont / où", "But that takes time and tools that many newsrooms do not have.", "que stands for the object: les rédactions n'ont pas ces outils"),
  p('B1', 'medias', "[Malgré] les défis, les journalistes congolais ont construit une véritable résistance.", "Pourtant / Cependant / Bien que", "Despite the challenges, Congolese journalists have built real resistance.", "malgré + noun; bien que needs a verb"),
  p('B2', 'medias', "Cette révélation devrait alarmer [tout] observateur des médias africains.", "tous / toute / toutes", "This revelation should alarm any observer of African media.", "tout + singular noun, no article: any, every"),
  p('A2', 'medias', "Il s'agissait d'une opération très [solide].", "solides / solidement / solidité", "It was a very solid operation.", "il s'agit de: it is, it concerns; très + adjective"),
  p('B2', 'medias', "Cette découverte confirme une réalité plus profonde qui échappe peut-être [aux] journalistes locaux.", "les / des / leurs", "This finding confirms a deeper reality that may be escaping local journalists.", "échapper à quelqu'un"),
  p('B2', 'medias', "L'IA générait des articles ensuite [réécrits] pour s'adapter à différents publics.", "réécrire / réécrites / réécrivent", "The AI generated articles that were then rewritten to suit different audiences.", "past participle agreeing with des articles"),
  p('B1', 'chine', "Ces accords existent, mais ils [concernent] presque exclusivement les élites officielles.", "concerne / concernant / concernés", "These agreements exist, but they apply almost exclusively to official elites.", "ils concernent: the -ent is silent"),
  p('B2', 'chine', "Enfin, le levier politique reste peu [exploité].", "exploiter / exploitée / exploite", "Finally, the political lever remains little used.", "rester + past participle; agrees with le levier"),
  p('A2', 'chine', "Le cas namibien est encore plus [parlant].", "parlé / parler / parle", "The Namibian case is even more telling.", "parlant = telling, revealing"),
  p('B2', 'chine', "Le projet a été contesté par l'opposition namibienne, qui [y] voyait une manœuvre politique.", "en / lui / le", "The project was challenged by the Namibian opposition, which saw it as a political manoeuvre.", "y voir: to see (something) in it; y replaces dans le projet"),
  p('B2', 'chine', "Les individus n'y occupent qu'une place [secondaire].", "secondaires / second / secondairement", "Individuals hold only a secondary place in it.", "ne … que = only"),
  p('A2', 'chine', "Plusieurs États africains ont [signé] des accords limités aux passeports diplomatiques et de service.", "signer / signés / signaient", "Several African states have signed agreements limited to diplomatic and service passports.", "avoir + past participle"),
  p('A2', 'chine', "Un paradoxe, les Chinois peuvent voyager [sans] visa dans plusieurs pays africains.", "pas / non / aucun", "A paradox: Chinese people can travel without a visa in several African countries.", "sans + noun, no article"),
  p('B1', 'lionnes', "Après trois finales [perdues], les Camerounaises ont enfin soulevé la Coupe d'Afrique des nations féminine.", "perdus / perdre / perdue", "After three lost finals, the Cameroonian women have finally lifted the Women's Africa Cup of Nations.", "agrees with trois finales, feminine plural"),
  p('B1', 'mots', "En quelque sorte, le dépanneur au Québec dépanne les consommateurs quand les autres magasins sont [fermés].", "fermer / fermées / fermé", "In a way, the dépanneur in Quebec helps shoppers out when the other shops are closed.", "dépanner: to help out; un dépanneur is a corner shop in Québec"),
  p('B1', 'mots', "Il a été largement remplacé par les lunettes modernes au [cours] du vingtième siècle.", "course / cour / courir", "It was largely replaced by modern glasses during the twentieth century.", "au cours de = during"),
];
