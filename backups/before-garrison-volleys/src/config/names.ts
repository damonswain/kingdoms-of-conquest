// Medieval name pools used to christen soldiers.
export const NAMES: Record<string, { first: string[]; by: string[] }> = {
  english: {
    first: ['Edmund', 'Godwin', 'Alfred', 'Harold', 'Wulfric', 'Osric', 'Edgar', 'Cedric', 'Aldous', 'Leofric', 'Roger', 'Hugh', 'Walter', 'Geoffrey', 'Simon', 'Thomas', 'Gilbert', 'Ralph', 'Stephen', 'Oswin', 'Eadric', 'Wymond', 'Piers', 'Robin'],
    by: ['of York', 'of Kent', 'of Mercia', 'the Bold', 'Longshanks', 'of Wessex', 'the Steadfast', 'of Lincoln', 'Fletcher', 'the Red', 'of Dover', 'Ironside', 'the Younger', 'of Sherwood'],
  },
  french: {
    first: ['Guillaume', 'Roland', 'Olivier', 'Thibault', 'Raoul', 'Gaston', 'Bertrand', 'Philippe', 'Étienne', 'Renaud', 'Hugues', 'Baudouin', 'Amaury', 'Gautier', 'Lancelin', 'Jehan', 'Godefroy', 'Yvain', 'Perceval', 'Aymeric', 'Enguerrand', 'Tancrède'],
    by: ['de Lyon', 'de Rouen', 'le Preux', 'de Poitiers', 'le Hardi', 'de Reims', "d'Anjou", 'le Brave', 'de Toulouse', 'de Chartres', 'le Lion', 'de Bourgogne', 'sans Peur'],
  },
  hre: {
    first: ['Konrad', 'Friedrich', 'Heinrich', 'Otto', 'Ludwig', 'Albrecht', 'Dietrich', 'Gottfried', 'Wolfram', 'Siegmund', 'Rudolf', 'Ulrich', 'Hartmann', 'Berthold', 'Lothar', 'Gerhard', 'Reinhard', 'Walther', 'Eberhard', 'Manfred', 'Arnulf', 'Burkhard'],
    by: ['von Köln', 'von Mainz', 'der Eiserne', 'von Schwaben', 'der Fromme', 'von Sachsen', 'von Worms', 'der Starke', 'von Bamberg', 'von Trier', 'der Treue', 'von Aachen', 'Eisenfaust'],
  },
  vikings: {
    first: ['Ragnar', 'Bjorn', 'Leif', 'Harald', 'Sigurd', 'Ivar', 'Ulf', 'Gunnar', 'Erik', 'Olaf', 'Thorvald', 'Hakon', 'Sven', 'Knut', 'Rolf', 'Egil', 'Halfdan', 'Torsten', 'Arne', 'Vidar', 'Asger', 'Styrbjorn'],
    by: ['Ironside', 'Bloodaxe', 'the Red', 'Forkbeard', 'Wolfsbane', 'the Boneless', 'Hardrada', 'Skullsplitter', 'the Tall', 'Stormborn', 'Raven-Feeder', 'the Unyielding', 'Oathkeeper', 'Seawolf'],
  },
};
