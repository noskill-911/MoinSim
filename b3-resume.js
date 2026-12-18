// Offer a shortcut only on devices with a saved B3 access. Never put the key into the link.
try {
  if(localStorage.getItem('moinsim:b3:v1'))document.getElementById('resumeB3').hidden=false;
} catch { /* Storage is optional. The standard entry remains available. */ }
