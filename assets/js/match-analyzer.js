const matchAnalyzerGameChoice = document.querySelector('#game-choice');
const dotaAnalysisBranch = document.querySelector('#dota-analysis-branch');
const demoAnalysisBranch = document.querySelector('#demo-analysis-branch');

if (matchAnalyzerGameChoice && dotaAnalysisBranch && demoAnalysisBranch) {
  function updateAnalysisBranch() {
    const showDota = matchAnalyzerGameChoice.value === 'dota2';

    dotaAnalysisBranch.hidden = !showDota;
    dotaAnalysisBranch.inert = !showDota;
    dotaAnalysisBranch.setAttribute('aria-hidden', String(!showDota));

    demoAnalysisBranch.hidden = showDota;
    demoAnalysisBranch.inert = showDota;
    demoAnalysisBranch.setAttribute('aria-hidden', String(showDota));
  }

  matchAnalyzerGameChoice.addEventListener('change', updateAnalysisBranch);
  updateAnalysisBranch();
}
