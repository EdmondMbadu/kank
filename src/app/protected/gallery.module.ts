import { CommonModule } from '@angular/common';
import { NgModule } from '@angular/core';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { RouterModule, Routes } from '@angular/router';
import { SharedModule } from '../shared/shared.module';
import { ClientGalleryComponent } from '../components/client-gallery/client-gallery.component';

const routes: Routes = [
  {
    path: 'client-gallery/:id',
    component: ClientGalleryComponent,
    data: { ownerType: 'client' },
  },
  {
    path: 'client-card-gallery/:id',
    component: ClientGalleryComponent,
    data: { ownerType: 'card' },
  },
  {
    path: 'trophy-gallery',
    component: ClientGalleryComponent,
    data: { ownerType: 'trophy' },
  },
];

@NgModule({
  declarations: [
    ClientGalleryComponent,
  ],
  imports: [
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    SharedModule,
    RouterModule.forChild(routes),
  ],
})
export class GalleryModule {}
