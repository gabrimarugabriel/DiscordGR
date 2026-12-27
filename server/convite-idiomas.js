// Frases das páginas públicas de convite nos idiomas mais comuns fora do português.
// Os nomes de botões do aplicativo são os mesmos de public/i18n.
const IDIOMAS = ['en', 'es', 'fr', 'de', 'it'];
const FRASES = {
  'Este convite não vale mais': ['This invite is no longer valid', 'Esta invitación ya no es válida', 'Cette invitation n’est plus valable', 'Diese Einladung ist nicht mehr gültig', 'Questo invito non è più valido'],
  'Peça outro para quem te chamou.': ['Ask the person who invited you for a new one.', 'Pide otra a quien te invitó.', 'Demandes-en une autre à la personne qui t’a invité.', 'Bitte die Person, die dich eingeladen hat, um eine neue.', 'Chiedine un altro a chi ti ha invitato.'],
  'Não tem nada neste endereço': ['There’s nothing at this address', 'No hay nada en esta dirección', 'Il n’y a rien à cette adresse', 'Unter dieser Adresse gibt es nichts', 'Non c’è niente a questo indirizzo'],
  'O link pode estar incompleto ou ter mudado de lugar.': ['The link may be incomplete or may have moved.', 'El enlace puede estar incompleto o haber cambiado de lugar.', 'Le lien est peut-être incomplet ou a changé de place.', 'Der Link ist vielleicht unvollständig oder wurde verschoben.', 'Il link potrebbe essere incompleto o essere stato spostato.'],
  'Calma aí': ['Slow down', 'Un momento', 'Doucement', 'Immer langsam', 'Un attimo'],
  'Foram muitos pedidos seguidos. Espere um minuto e abra o link de novo.': ['Too many requests in a row. Wait a minute and open the link again.', 'Demasiadas solicitudes seguidas. Espera un minuto y vuelve a abrir el enlace.', 'Trop de demandes à la suite. Attends une minute et rouvre le lien.', 'Zu viele Anfragen hintereinander. Warte eine Minute und öffne den Link noch einmal.', 'Troppe richieste di fila. Aspetta un minuto e riapri il link.'],
  'Abrir o NiteGR': ['Open NiteGR', 'Abrir NiteGR', 'Ouvrir NiteGR', 'NiteGR öffnen', 'Apri NiteGR'],
  'Baixar para Windows': ['Download for Windows', 'Descargar para Windows', 'Télécharger pour Windows', 'Für Windows herunterladen', 'Scarica per Windows'],
  '1 membro': ['1 member', '1 miembro', '1 membre', '1 Mitglied', '1 membro'],
  '{0} membros': ['{0} members', '{0} miembros', '{0} membres', '{0} Mitglieder', '{0} membri'],
  'Entre em {0} no NiteGR': ['Join {0} on NiteGR', 'Únete a {0} en NiteGR', 'Rejoins {0} sur NiteGR', 'Tritt {0} auf NiteGR bei', 'Entra in {0} su NiteGR'],
  'Converse por texto e por voz. Se não tiver conta, você cria na hora.': ['Chat by text and voice. If you don’t have an account, you can create one right away.', 'Habla por texto y por voz. Si no tienes cuenta, la creas al momento.', 'Discute par écrit et à la voix. Si tu n’as pas de compte, tu le crées tout de suite.', 'Schreib und sprich mit anderen. Wenn du noch kein Konto hast, erstellst du es sofort.', 'Chatta per iscritto e a voce. Se non hai un account, lo crei subito.'],
  'Você foi convidado para': ['You’ve been invited to', 'Te invitaron a', 'Tu as reçu une invitation pour', 'Du wurdest eingeladen zu', 'Ti hanno invitato in'],
  'Entrar no servidor': ['Join the server', 'Entrar al servidor', 'Rejoindre le serveur', 'Server beitreten', 'Entra nel server'],
  'Já tem o aplicativo? Abra o NiteGR, toque no + no alto da tela, depois em “Tenho um convite”, e cole este código:': [
    'Already have the app? Open NiteGR, tap + at the top of the screen, then “I have an invite”, and paste this code:', '¿Ya tienes la aplicación? Abre NiteGR, toca + en la parte de arriba, luego “Tengo una invitación”, y pega este código:',
    'Tu as déjà l’application ? Ouvre NiteGR, touche + en haut de l’écran, puis « J’ai une invitation », et colle ce code :', 'Hast du die App schon? Öffne NiteGR, tippe oben auf +, dann auf „Ich hab eine Einladung“, und füge diesen Code ein:',
    'Hai già l’app? Apri NiteGR, tocca + in alto, poi “Ho un invito”, e incolla questo codice:'],
  'Me adiciona no NiteGR: #{0}': ['Add me on NiteGR: #{0}', 'Agrégame en NiteGR: #{0}', 'Ajoute-moi sur NiteGR : #{0}', 'Füg mich auf NiteGR hinzu: #{0}', 'Aggiungimi su NiteGR: #{0}'],
  'Alguém quer conversar com você': ['Someone wants to chat with you', 'Alguien quiere hablar contigo', 'Quelqu’un veut discuter avec toi', 'Jemand möchte mit dir schreiben', 'Qualcuno vuole parlare con te'],
  'Esse é o número da pessoa no NiteGR. Entre ou crie sua conta para adicionar.': ['This is the person’s number on NiteGR. Sign in or create your account to add them.', 'Este es el número de la persona en NiteGR. Entra o crea tu cuenta para agregarla.', 'C’est le numéro de cette personne sur NiteGR. Connecte-toi ou crée ton compte pour l’ajouter.', 'Das ist die Nummer der Person auf NiteGR. Melde dich an oder erstelle dein Konto, um sie hinzuzufügen.', 'Questo è il numero della persona su NiteGR. Accedi o crea il tuo account per aggiungerla.'],
  'Adicionar no NiteGR': ['Add on NiteGR', 'Agregar en NiteGR', 'Ajouter sur NiteGR', 'Auf NiteGR hinzufügen', 'Aggiungi su NiteGR'],
  'Já tem o aplicativo? Abra o NiteGR, toque em “Adicionar amigo” e digite este número:': [
    'Already have the app? Open NiteGR, tap “Add friend” and type this number:', '¿Ya tienes la aplicación? Abre NiteGR, toca “Agregar amigo” y escribe este número:', 'Tu as déjà l’application ? Ouvre NiteGR, touche « Ajouter un ami » et saisis ce numéro :',
    'Hast du die App schon? Öffne NiteGR, tippe auf „Freund hinzufügen“ und gib diese Nummer ein:', 'Hai già l’app? Apri NiteGR, tocca “Aggiungi amico” e scrivi questo numero:']
};

// O primeiro idioma do navegador. Sem cabeçalho, com "*" ou em português fica como sempre foi; idioma sem tradução vê em inglês.
function idiomaDe(req) {
  const pedido = String(req.headers['accept-language'] || '').split(',')[0].split(';')[0].trim().toLowerCase().split('-')[0];
  return !pedido || pedido === '*' || pedido === 'pt' ? 'pt-BR' : IDIOMAS.includes(pedido) ? pedido : 'en';
}
// tr('{0} membros', 3). Quem usa passa o resultado por esc(): o valor pode ser o nome de um servidor.
const tradutor = (idioma) => (frase, valor = '') => (FRASES[frase]?.[IDIOMAS.indexOf(idioma)] || frase).replace('{0}', () => valor);

module.exports = { idiomaDe, tradutor };
