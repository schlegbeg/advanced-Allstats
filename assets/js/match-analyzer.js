const matchAnalyzerGameChoice = document.querySelector('#game-choice');
const dotaAnalysisBranch = document.querySelector('#dota-analysis-branch');
const chessAnalysisBranch = document.querySelector('#chess-analysis-branch');
const demoAnalysisBranch = document.querySelector('#demo-analysis-branch');

if (matchAnalyzerGameChoice && dotaAnalysisBranch && demoAnalysisBranch) {
  function updateAnalysisBranch() {
    const showDota = matchAnalyzerGameChoice.value === 'dota2';

    dotaAnalysisBranch.hidden = !showDota;
    dotaAnalysisBranch.inert = !showDota;
    dotaAnalysisBranch.setAttribute('aria-hidden', String(!showDota));

    const showChess = Boolean(chessAnalysisBranch) && matchAnalyzerGameChoice.value === 'chess';
    if (chessAnalysisBranch) {
      chessAnalysisBranch.hidden = !showChess;
      chessAnalysisBranch.inert = !showChess;
      chessAnalysisBranch.setAttribute('aria-hidden', String(!showChess));
    }
    const hideDemo = showDota || showChess;
    demoAnalysisBranch.hidden = hideDemo;
    demoAnalysisBranch.inert = hideDemo;
    demoAnalysisBranch.setAttribute('aria-hidden', String(hideDemo));
  }

  matchAnalyzerGameChoice.addEventListener('change', updateAnalysisBranch);
  updateAnalysisBranch();
}
