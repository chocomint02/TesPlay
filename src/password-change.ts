/** Mirrors the server's password rules so the form can explain a problem before sending. */
export function passwordChangeProblem(current:string,next:string,confirm:string):string {
  if(!current)return 'Enter your current password.';
  if(next.length<12||next.length>256)return 'Use a password between 12 and 256 characters.';
  if(next!==confirm)return 'The new passwords do not match.';
  if(next===current)return 'Choose a password you are not using now.';
  return '';
}
