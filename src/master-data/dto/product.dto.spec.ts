import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateProductDto } from './create-product.dto';
import { UpdateProductDto } from './update-product.dto';

describe('Product type', () => {
  const product = {
    sku: 'BAG',
    name: 'Bag',
    baseUnitId: '3f0c2f0e-6f0e-4c39-9d0b-0a4b8a2f6a11',
  };

  it.each([CreateProductDto, UpdateProductDto])('allows only physical goods: %p', async (Dto) => {
    const check = (productType?: string) =>
      validate(plainToInstance<object, object>(Dto, { ...product, productType }));

    expect(await check()).toEqual([]);
    expect(await check('STOCKED')).toEqual([]);
    for (const productType of ['SERVICE', 'NON_STOCK']) {
      const errors = await check(productType);
      expect(errors.map((error) => error.constraints)).toEqual([
        { isIn: 'Only physical goods can be added for now.' },
      ]);
    }
  });
});
