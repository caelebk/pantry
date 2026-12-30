import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { IngredientCategory } from '@models/ingredient-category.model';
import { firstValueFrom } from 'rxjs';
import { Kitchen } from '../../core/models/auth.model';
import { AuthService } from '../../core/services/auth.service';
import { IngredientCategoryService } from './ingredient-category.service';

describe('IngredientCategoryService', () => {
  let service: IngredientCategoryService;
  let httpMock: HttpTestingController;

  const mockCategories: IngredientCategory[] = [
    { id: 1, name: 'Protein & Dairy' },
    { id: 2, name: 'Fiber & Produce' },
  ];

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [IngredientCategoryService],
    });

    service = TestBed.inject(IngredientCategoryService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should fetch all ingredient categories', async () => {
    const promise = firstValueFrom(service.getIngredientCategories());

    const req = httpMock.expectOne('/api/v1/ingredient-categories');
    expect(req.request.method).toBe('GET');
    req.flush({ status: 'success', data: mockCategories });

    const categories = await promise;
    expect(categories.length).toBe(2);
    expect(categories[0].name).toBe('Protein & Dairy');
  });

  it('should refetch categories when the active kitchen changes', async () => {
    const authService = TestBed.inject(AuthService);
    authService.activeKitchen.set({ id: 'kitchen-1' } as Kitchen);

    const first = firstValueFrom(service.getIngredientCategories());
    httpMock.expectOne('/api/v1/ingredient-categories').flush({
      status: 'success',
      data: mockCategories,
    });
    expect((await first).length).toBe(2);

    authService.activeKitchen.set({ id: 'kitchen-2' } as Kitchen);
    const second = firstValueFrom(service.getIngredientCategories());
    httpMock
      .expectOne('/api/v1/ingredient-categories')
      .flush({ status: 'success', data: [{ id: 3, name: 'Spices & Baking' }] });

    const categories = await second;
    expect(categories.length).toBe(1);
    expect(categories[0].name).toBe('Spices & Baking');
  });

  it('should fetch ingredient category by id', async () => {
    const promise = firstValueFrom(service.getIngredientCategoryById(1));

    const req = httpMock.expectOne('/api/v1/ingredient-categories/1');
    expect(req.request.method).toBe('GET');
    req.flush({ status: 'success', data: mockCategories[0] });

    const category = await promise;
    expect(category.id).toBe(1);
    expect(category.name).toBe('Protein & Dairy');
  });

  it('should invalidate cache when invalidateCache is called', async () => {
    const first = firstValueFrom(service.getIngredientCategories());
    httpMock
      .expectOne('/api/v1/ingredient-categories')
      .flush({ status: 'success', data: mockCategories });
    await first;

    // Without invalidation, cache is reused.
    const cached = await firstValueFrom(service.getIngredientCategories());
    expect(cached.length).toBe(2);
    httpMock.expectNone('/api/v1/ingredient-categories');

    service.invalidateCache();

    const second = firstValueFrom(service.getIngredientCategories());
    const req = httpMock.expectOne('/api/v1/ingredient-categories');
    expect(req.request.method).toBe('GET');
    req.flush({ status: 'success', data: [mockCategories[0]] });
    expect((await second).length).toBe(1);
  });

  it('should create an ingredient category and invalidate cache', async () => {
    const initial = firstValueFrom(service.getIngredientCategories());
    httpMock
      .expectOne('/api/v1/ingredient-categories')
      .flush({ status: 'success', data: mockCategories });
    await initial;

    const payload = {
      name: 'Baking',
      icon: '🌾',
      color: '#4f46e5',
      description: 'Flours and sugars',
    };
    const created: IngredientCategory = { id: 3, ...payload };

    const createPromise = firstValueFrom(service.createIngredientCategory(payload));
    const createReq = httpMock.expectOne('/api/v1/ingredient-categories');
    expect(createReq.request.method).toBe('POST');
    expect(createReq.request.body).toEqual(payload);
    createReq.flush({ status: 'success', data: created });

    expect(await createPromise).toEqual(created);

    const refetched = firstValueFrom(service.getIngredientCategories());
    const refetchReq = httpMock.expectOne('/api/v1/ingredient-categories');
    expect(refetchReq.request.method).toBe('GET');
    refetchReq.flush({ status: 'success', data: [...mockCategories, created] });
    expect((await refetched).length).toBe(3);
  });

  it('should update an ingredient category and invalidate cache', async () => {
    const initial = firstValueFrom(service.getIngredientCategories());
    httpMock
      .expectOne('/api/v1/ingredient-categories')
      .flush({ status: 'success', data: mockCategories });
    await initial;

    const payload = { name: 'Proteins', icon: null, color: '#0284c7', description: null };
    const updated: IngredientCategory = { id: 1, name: 'Proteins', color: '#0284c7' };

    const updatePromise = firstValueFrom(service.updateIngredientCategory(1, payload));
    const updateReq = httpMock.expectOne('/api/v1/ingredient-categories/1');
    expect(updateReq.request.method).toBe('PUT');
    expect(updateReq.request.body).toEqual(payload);
    updateReq.flush({ status: 'success', data: updated });

    expect(await updatePromise).toEqual(updated);

    const refetched = firstValueFrom(service.getIngredientCategories());
    httpMock
      .expectOne('/api/v1/ingredient-categories')
      .flush({ status: 'success', data: [updated, mockCategories[1]] });
    expect((await refetched)[0].name).toBe('Proteins');
  });

  it('should delete an ingredient category and invalidate cache', async () => {
    const initial = firstValueFrom(service.getIngredientCategories());
    httpMock
      .expectOne('/api/v1/ingredient-categories')
      .flush({ status: 'success', data: mockCategories });
    await initial;

    const deletePromise = firstValueFrom(service.deleteIngredientCategory(2));
    const deleteReq = httpMock.expectOne('/api/v1/ingredient-categories/2');
    expect(deleteReq.request.method).toBe('DELETE');
    deleteReq.flush({ status: 'success', data: { deleted: true } });

    expect(await deletePromise).toEqual({ deleted: true });

    const refetched = firstValueFrom(service.getIngredientCategories());
    httpMock
      .expectOne('/api/v1/ingredient-categories')
      .flush({ status: 'success', data: [mockCategories[0]] });
    expect((await refetched).length).toBe(1);
  });
});
