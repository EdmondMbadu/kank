import { NgModule } from '@angular/core';
import { CommonModule, NgOptimizedImage } from '@angular/common';
import { FormsModule } from '@angular/forms';

import { PublicRoutingModule } from './public-routing.module';
import { LandingPageComponent } from '../components/landing-page/landing-page.component';
import { PublicShellComponent } from './public-shell/public-shell.component';

@NgModule({
  declarations: [
    PublicShellComponent,
    LandingPageComponent,
  ],
  imports: [
    CommonModule,
    FormsModule,
    PublicRoutingModule,
    NgOptimizedImage,
  ],
})
export class PublicModule {}
