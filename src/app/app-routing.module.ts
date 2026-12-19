import { NgModule } from '@angular/core';
import { CanMatchFn, RouterModule, Routes } from '@angular/router';

const publicPage: CanMatchFn = (_, segments) =>
  !segments.length || ['forgot-password', 'create-account', 'prise-contact', 'verify-email']
    .includes(segments[0].path);

export const routes: Routes = [
  {
    path: '',
    // Deep links to everyday screens should skip the anonymous pages entirely.
    canMatch: [publicPage],
    loadChildren: () =>
      import('./public/public.module').then((m) => m.PublicModule),
  },
  {
    path: '',
    loadChildren: () =>
      import('./protected/protected.module').then((m) => m.ProtectedModule),
  },
  { path: '**', redirectTo: '' },
];

@NgModule({
  imports: [
    RouterModule.forRoot(routes, {
      scrollPositionRestoration: 'enabled',
      anchorScrolling: 'enabled',
      scrollOffset: [0, 80],
      initialNavigation: 'enabledBlocking',
    }),
  ],
  exports: [RouterModule],
})
export class AppRoutingModule {}
