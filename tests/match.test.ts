import { describe, expect, it } from 'vitest';
import { matchAnswer, sameText } from '../lib/match';
import { getQuestion } from '../lib/questions';

// [question id, what was typed, English name of the expected answer, or null for "must miss"]
type Case = [string, string, string | null];

const groups: Record<string, Case[]> = {
  'related things are not the answer': [
    ['sabores-agua', 'cucumber', null],
    ['sabores-agua', 'pepino', null],
    ['sabores-agua', 'mango', null],
    ['sabores-agua', 'melon', 'Cantaloupe'],
    ['zoologico', 'leopard', null],
    ['zoologico', 'foca', null],
    ['fast:color-carro', 'amarillo', null],
    ['fast:ciudad-mexico', 'Oaxaca', null],
    ['fast:mes-favorito', 'abril', null],
    ['helado', 'coffee', null],
    ['pozole', 'cabbage', null],
    ['cosas-perdidas', 'scissors', null],
    ['antes-dormir', 'ir al baño', null],
  ],
  'real words are not typos': [
    ['tianguis', 'flood', null],
    ['tianguis', 'roca', null],
    ['quinceanera', 'bank', null],
    ['rosca-reyes', 'cabello', null],
    ['ofrenda', 'cereza', null],
    ['grito', 'hate', null],
    ['animal-granja', 'mar', null],
    ['fast:cosa-fria', 'té helado', null],
    ['fast:con-hielo', 'helado', null],
    ['fast:con-hielo', 'te helado', 'Iced tea'],
    ['fast:abrir', 'tape', null],
  ],
  'accents and capitals': [
    ['tarde-trabajo', 'camion', 'Missed the bus'],
    ['tarde-trabajo', 'CAMIÓN', 'Missed the bus'],
    ['frio', 'sueter', 'Wear a jacket'],
    ['pizza', 'champinones', 'Mushrooms'],
    ['pizza', 'PIÑA', 'Pineapple'],
    ['pizza', 'pina', 'Pineapple'],
    ['ofrenda', 'cempasuchil', 'Marigolds'],
    ['taqueria', 'LiMoN', 'Lime'],
    ['avion', 'musica', 'Listen to music'],
  ],
  articles: [
    ['cocina', 'la estufa', 'Stove'],
    ['cocina', 'el refri', 'Refrigerator'],
    ['cocina', 'the fridge', 'Refrigerator'],
    ['cocina', 'a sink', 'Sink'],
    ['loteria', 'gallo', 'The rooster'],
    ['loteria', 'the rooster', 'The rooster'],
    ['amarillo', 'un platano', 'Banana'],
    ['posada', 'una piñata', 'Piñata'],
  ],
  plurals: [
    ['cocina', 'estufas', 'Stove'],
    ['escuela-mochila', 'lapiz', 'Pencils and pens'],
    ['escuela-mochila', 'lapices', 'Pencils and pens'],
    ['olvidar', 'llave', 'Keys'],
    ['picnic', 'ant', 'Ants'],
    ['picnic', 'hormiga', 'Ants'],
    ['quinceanera', 'dresses', 'Big dress'],
    ['quinceanera', 'pasteles', 'Cake'],
    ['fast:parte-cuerpo', 'foot', 'Feet'],
    ['fast:color-carro', 'grises', 'Gray or silver'],
  ],
  typos: [
    ['cocina', 'refrijerador', 'Refrigerator'],
    ['cocina', 'refridgerator', 'Refrigerator'],
    ['cocina', 'estuffa', 'Stove'],
    ['cocina', 'microndas', 'Microwave'],
    ['taqueria', 'cebola', 'Onion'],
    ['taqueria', 'guacamloe', 'Guacamole'],
    ['desayuno-mexicano', 'chilaqiles', 'Chilaquiles'],
    ['playa', 'sunscren', 'Sunscreen'],
    ['zoologico', 'elefnate', 'Elephant'],
    ['zoologico', 'girafe', 'Giraffe'],
    ['helado', 'choclate', 'Chocolate'],
    ['pizza', 'peperonni', 'Pepperoni'],
  ],
  'sounds-alike spelling': [
    ['animal-granja', 'baca', 'Cow'],
    ['animal-granja', 'cavallo', 'Horse'],
    ['supermercado', 'uevos', 'Eggs'],
    ['cocina', 'cuchiyos', 'Silverware'],
    ['fast:en-bano', 'rregadera', 'Shower'],
    ['llorar', 'sebolla', 'Onions'],
    ['musica-fiesta', 'regeton', 'Reggaeton'],
    ['sabores-agua', 'orchata', 'Horchata'],
  ],
  'either language, extra words': [
    ['cochera', 'carro', 'Car'],
    ['cochera', 'coche', 'Car'],
    ['cochera', 'auto', 'Car'],
    ['cochera', 'my car', 'Car'],
    ['primera-cita', 'ir a la playa', 'Beach'],
    ['primera-cita', 'go to the movies', 'The movies'],
    ['quehacer', 'lavar los trastes', 'Washing dishes'],
    ['quehacer', 'wash the dishes', 'Washing dishes'],
    ['frio', 'tomar chocolate caliente', 'Drink something hot'],
    ['picnic', 'lluvia', 'Rain'],
    ['picnic', 'its raining', 'Rain'],
    ['olvidar', 'el teléfono', 'Phone'],
    ['botana-chile', 'papitas', 'Chips'],
    ['perro-llegada', 'mueve la cola', 'Wag its tail'],
    ['perro-llegada', 'el perro mueve la cola mucho', 'Wag its tail'],
    ['playa', 'my beach towel', 'Towel'],
  ],
  'must miss': [
    ['cocina', 'cama', null],
    ['cocina', 'toilet', null],
    ['cocina', '', null],
    ['cocina', '???', null],
    ['cocina', 'x', null],
    ['animal-granja', 'gato', null],
    ['animal-granja', 'boat', null],
    ['animal-granja', 'plato', null],
    ['animal-granja', 'elephant', null],
    ['pizza', 'jabon', null],
    ['redondo', 'cuadrado', null],
    ['taqueria', 'cerebro', null],
    ['zoologico', 'perro', null],
    ['fast:mascota', 'rat', null],
    ['fast:mascota', 'plato', null],
    ['loteria', 'soldado', null],
    ['quehacer', 'cocinar', null],
    ['olvidar', 'the', null],
    ['frio', 'tomar', null],
    ['animal-granja', 'hot dog stand', null],
  ],
};

describe('answer judging', () => {
  for (const [name, cases] of Object.entries(groups)) {
    describe(name, () => {
      it.each(cases)('%s: "%s" → %s', (id, typed, expected) => {
        const q = getQuestion(id.replace('fast:', ''));
        const i = matchAnswer(typed, q.answers);
        expect(i < 0 ? null : q.answers[i].en).toBe(expected);
      });
    });
  }

  it('has at least 50 cases', () => {
    expect(Object.values(groups).flat().length).toBeGreaterThanOrEqual(50);
  });

  it('spots repeated answers that are not on the board', () => {
    expect(sameText('El Dinosaurio', 'dinosaurios')).toBe(true);
    expect(sameText('dinosaurio', 'unicornio')).toBe(false);
  });
});
